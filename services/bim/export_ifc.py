"""Export a FORM/AI project job to semantic IFC4."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import ifcopenshell
import ifcopenshell.api.aggregate
import ifcopenshell.api.context
import ifcopenshell.api.feature
import ifcopenshell.api.geometry
import ifcopenshell.api.project
import ifcopenshell.api.pset
import ifcopenshell.api.root
import ifcopenshell.api.spatial
import ifcopenshell.api.unit


def placement(x: float, y: float, z: float, angle: float = 0.0) -> list[list[float]]:
    return [
        [math.cos(angle), -math.sin(angle), 0.0, x],
        [math.sin(angle), math.cos(angle), 0.0, y],
        [0.0, 0.0, 1.0, z],
        [0.0, 0.0, 0.0, 1.0],
    ]


def assign_body(model, product, representation, matrix, storey=None) -> None:
    ifcopenshell.api.geometry.assign_representation(model, product=product, representation=representation)
    ifcopenshell.api.geometry.edit_object_placement(model, product=product, matrix=matrix)
    if storey is not None:
        ifcopenshell.api.spatial.assign_container(model, relating_structure=storey, products=[product])


def export_project(input_path: Path, output_path: Path) -> None:
    data = json.loads(input_path.read_text(encoding="utf-8"))
    if data.get("schemaVersion") not in (1, 2):
        raise ValueError("Unsupported project schema version")
    data.setdefault("slabs", [])
    data.setdefault("roofs", [])
    data.setdefault("openings", [])
    data.setdefault("rooms", [])
    data.setdefault("stairs", [])
    data.setdefault("grids", [])
    data.setdefault("columns", [])
    data.setdefault("beams", [])
    legacy_level = data["level"]
    data.setdefault("levels", [legacy_level])
    for collection in (
        "walls", "slabs", "roofs", "openings", "rooms", "stairs",
        "grids", "columns", "beams",
    ):
        for item in data[collection]:
            item.setdefault("levelId", legacy_level["id"])

    model = ifcopenshell.api.project.create_file(version="IFC4")
    project = ifcopenshell.api.root.create_entity(model, ifc_class="IfcProject", name=data["name"])
    ifcopenshell.api.unit.assign_unit(model)
    model_context = ifcopenshell.api.context.add_context(model, context_type="Model")
    body = ifcopenshell.api.context.add_context(model, context_type="Model", context_identifier="Body", target_view="MODEL_VIEW", parent=model_context)
    site = ifcopenshell.api.root.create_entity(model, ifc_class="IfcSite", name="Site")
    building = ifcopenshell.api.root.create_entity(model, ifc_class="IfcBuilding", name=data["name"])
    storeys = {}
    for level in sorted(data["levels"], key=lambda item: item["elevation"]):
        storey = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcBuildingStorey", name=level["name"]
        )
        storey.LongName = level["id"]
        storey.Elevation = level["elevation"]
        storeys[level["id"]] = storey
    ifcopenshell.api.aggregate.assign_object(model, relating_object=project, products=[site])
    ifcopenshell.api.aggregate.assign_object(model, relating_object=site, products=[building])
    ifcopenshell.api.aggregate.assign_object(model, relating_object=building, products=list(storeys.values()))

    for level_id, axes in {
        level["id"]: [axis for axis in data["grids"] if axis["levelId"] == level["id"]]
        for level in data["levels"]
    }.items():
        if not axes:
            continue
        grid = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcGrid", name=f"Structural grid - {storeys[level_id].Name}"
        )
        ifcopenshell.api.spatial.assign_container(
            model, relating_structure=storeys[level_id], products=[grid]
        )
        u_axes, v_axes = [], []
        for item in axes:
            start, end = item["start"], item["end"]
            point_a = model.createIfcCartesianPoint(
                (float(start[0] * 1000), float(start[2] * 1000))
            )
            point_b = model.createIfcCartesianPoint(
                (float(end[0] * 1000), float(end[2] * 1000))
            )
            curve = model.createIfcPolyline((point_a, point_b))
            axis = model.createIfcGridAxis(item["name"], curve, True)
            if abs(end[0] - start[0]) >= abs(end[2] - start[2]):
                u_axes.append(axis)
            else:
                v_axes.append(axis)
        grid.UAxes = u_axes or v_axes[:1]
        grid.VAxes = v_axes

    for item in data["columns"]:
        if item["width"] <= 0 or item["depth"] <= 0 or item["height"] <= 0:
            continue
        column = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcColumn", name=item["name"]
        )
        column.Tag = item["id"]
        representation = ifcopenshell.api.geometry.add_slab_representation(
            model,
            context=body,
            depth=item["height"],
            polyline=[
                (-item["width"] / 2, -item["depth"] / 2),
                (item["width"] / 2, -item["depth"] / 2),
                (item["width"] / 2, item["depth"] / 2),
                (-item["width"] / 2, item["depth"] / 2),
            ],
        )
        storey = storeys[item["levelId"]]
        assign_body(
            model,
            column,
            representation,
            placement(item["position"][0], item["position"][2], storey.Elevation),
            storey,
        )

    for item in data["beams"]:
        start, end = item["start"], item["end"]
        dx, dy = end[0] - start[0], end[2] - start[2]
        length, angle = math.hypot(dx, dy), math.atan2(dy, dx)
        if length <= 0 or item["width"] <= 0 or item["depth"] <= 0:
            continue
        beam = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcBeam", name=item["name"]
        )
        beam.Tag = item["id"]
        representation = ifcopenshell.api.geometry.add_slab_representation(
            model,
            context=body,
            depth=item["depth"],
            polyline=[(0.0, -item["width"] / 2), (length, -item["width"] / 2),
                      (length, item["width"] / 2), (0.0, item["width"] / 2)],
        )
        storey = storeys[item["levelId"]]
        assign_body(
            model,
            beam,
            representation,
            placement(start[0], start[2], storey.Elevation + item["elevation"] - item["depth"], angle),
            storey,
        )

    walls = {}
    wall_data_by_id = {}
    for item in data["walls"]:
        start, end = item["start"], item["end"]
        dx, dy = end[0] - start[0], end[2] - start[2]
        length, angle = math.hypot(dx, dy), math.atan2(dy, dx)
        if length <= 0:
            continue
        wall = ifcopenshell.api.root.create_entity(model, ifc_class="IfcWall", name=item["name"])
        wall.Tag = item["id"]
        representation = ifcopenshell.api.geometry.add_wall_representation(model, context=body, length=length, height=item["height"], thickness=item["thickness"])
        storey = storeys[item["levelId"]]
        assign_body(model, wall, representation, placement(start[0], start[2], storey.Elevation, angle), storey)
        walls[item["id"]] = wall
        wall_data_by_id[item["id"]] = item

    for item in data["slabs"]:
        x0, x1 = sorted((item["start"][0], item["end"][0]))
        y0, y1 = sorted((item["start"][2], item["end"][2]))
        width, depth = x1 - x0, y1 - y0
        if width <= 0 or depth <= 0:
            continue
        slab = ifcopenshell.api.root.create_entity(model, ifc_class="IfcSlab", name=item["name"])
        slab.Tag = item["id"]
        representation = ifcopenshell.api.geometry.add_slab_representation(
            model,
            context=body,
            depth=item["thickness"],
            polyline=[(0.0, 0.0), (width, 0.0), (width, depth), (0.0, depth)],
        )
        storey = storeys[item["levelId"]]
        assign_body(model, slab, representation, placement(x0, y0, storey.Elevation - item["thickness"]), storey)

    for item in data["roofs"]:
        x0, x1 = sorted((item["start"][0], item["end"][0]))
        y0, y1 = sorted((item["start"][2], item["end"][2]))
        width, depth = x1 - x0, y1 - y0
        if width <= 0 or depth <= 0 or item["rise"] <= 0:
            continue
        roof = ifcopenshell.api.root.create_entity(model, ifc_class="IfcRoof", name=item["name"])
        roof.Tag = item["id"]
        storey = storeys[item["levelId"]]
        ifcopenshell.api.spatial.assign_container(model, relating_structure=storey, products=[roof])
        span = depth if item["gableAxis"] == "x" else width
        run = span / 2
        slope = math.atan2(item["rise"], run)
        slope_length = math.hypot(run, item["rise"])
        planes = []
        for index, side in enumerate((-1, 1), start=1):
            slab = ifcopenshell.api.root.create_entity(
                model,
                ifc_class="IfcSlab",
                predefined_type="ROOF",
                name=f"{item['name']} plane {index}",
            )
            slab.Tag = f"{item['id']}-plane-{index}"
            plane_width = width if item["gableAxis"] == "x" else depth
            representation = ifcopenshell.api.geometry.add_slab_representation(
                model,
                context=body,
                depth=item["thickness"],
                x_angle=side * slope,
                polyline=[(0.0, 0.0), (plane_width, 0.0), (plane_width, slope_length), (0.0, slope_length)],
            )
            if item["gableAxis"] == "x":
                origin_y = y0 if side == 1 else y1
                angle = 0.0 if side == 1 else math.pi
                matrix = placement(x0, origin_y, storey.Elevation + item["baseElevation"], angle)
            else:
                origin_x = x1 if side == 1 else x0
                angle = math.pi / 2 if side == 1 else -math.pi / 2
                matrix = placement(origin_x, y0, storey.Elevation + item["baseElevation"], angle)
            assign_body(model, slab, representation, matrix)
            planes.append(slab)
        ifcopenshell.api.aggregate.assign_object(model, relating_object=roof, products=planes)

    for item in data["rooms"]:
        boundary = [(point[0], point[2]) for point in item["boundary"]]
        if len(boundary) < 3:
            continue
        space = ifcopenshell.api.root.create_entity(model, ifc_class="IfcSpace", name=item["name"])
        space.LongName = item["id"]
        representation = ifcopenshell.api.geometry.add_slab_representation(
            model,
            context=body,
            depth=0.02,
            polyline=boundary,
        )
        storey = storeys[item["levelId"]]
        assign_body(model, space, representation, placement(0, 0, storey.Elevation))
        ifcopenshell.api.aggregate.assign_object(model, relating_object=storey, products=[space])
        properties = ifcopenshell.api.pset.add_pset(model, product=space, name="Pset_SpaceCommon")
        ifcopenshell.api.pset.edit_pset(
            model,
            pset=properties,
            properties={
                "GrossFloorArea": item["area"],
                "Perimeter": item["perimeter"],
                "FloorFinish": item["finish"],
            },
        )

    for item in data["openings"]:
        host = walls.get(item["hostWallId"])
        host_data = wall_data_by_id.get(item["hostWallId"])
        if host is None or host_data is None:
            continue
        start, end = host_data["start"], host_data["end"]
        dx, dy = end[0] - start[0], end[2] - start[2]
        length, angle = math.hypot(dx, dy), math.atan2(dy, dx)
        ux, uy = dx / length, dy / length
        left = item["offset"] - item["width"] / 2
        x, y = start[0] + ux * left, start[2] + uy * left
        storey = storeys[item["levelId"]]
        z = storey.Elevation + item["sillHeight"]

        opening = ifcopenshell.api.root.create_entity(model, ifc_class="IfcOpeningElement", name=f"Opening for {item['name']}")
        opening.Tag = f"opening-{item['id']}"
        opening_representation = ifcopenshell.api.geometry.add_wall_representation(
            model,
            context=body,
            length=item["width"],
            height=item["height"],
            thickness=host_data["thickness"] + 0.04,
        )
        assign_body(model, opening, opening_representation, placement(x, y, z, angle))
        ifcopenshell.api.feature.add_feature(model, feature=opening, element=host)

        ifc_class = "IfcDoor" if item["type"] == "door" else "IfcWindow"
        filling = ifcopenshell.api.root.create_entity(model, ifc_class=ifc_class, name=item["name"])
        filling.Tag = item["id"]
        filling_representation = ifcopenshell.api.geometry.add_wall_representation(
            model,
            context=body,
            length=item["width"],
            height=item["height"],
            thickness=min(0.08, host_data["thickness"]),
        )
        assign_body(model, filling, filling_representation, placement(x, y, z, angle), storey)
        ifcopenshell.api.feature.add_filling(model, opening=opening, element=filling)

    for item in data["stairs"]:
        start, end = item["start"], item["end"]
        dx, dy = end[0] - start[0], end[2] - start[2]
        length, angle = math.hypot(dx, dy), math.atan2(dy, dx)
        if length <= 0 or item["height"] <= 0:
            continue
        storey = storeys[item["levelId"]]
        stair = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcStair", predefined_type="STRAIGHT_RUN_STAIR", name=item["name"]
        )
        stair.Tag = item["id"]
        ifcopenshell.api.spatial.assign_container(model, relating_structure=storey, products=[stair])
        flight = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcStairFlight", name=f"{item['name']} flight"
        )
        flight.Tag = f"{item['id']}-flight"
        flight.NumberOfRisers = int(item["riserCount"])
        flight.NumberOfTreads = max(1, int(item["riserCount"]) - 1)
        flight.RiserHeight = item["height"] / item["riserCount"]
        flight.TreadLength = item["treadDepth"]
        representation = ifcopenshell.api.geometry.add_slab_representation(
            model,
            context=body,
            depth=max(0.12, item["height"]),
            polyline=[(0.0, 0.0), (length, 0.0), (length, item["width"]), (0.0, item["width"])],
        )
        assign_body(model, flight, representation, placement(start[0], start[2], storey.Elevation, angle))
        ifcopenshell.api.aggregate.assign_object(model, relating_object=stair, products=[flight])

    output_path.parent.mkdir(parents=True, exist_ok=True)
    model.write(str(output_path))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: export_ifc.py <project.json> <output.ifc>")
    export_project(Path(sys.argv[1]), Path(sys.argv[2]))
