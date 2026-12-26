"""Export a FORM/AI project job to semantic IFC4."""

from __future__ import annotations

import json
import math
import sys
import uuid
from pathlib import Path

import ifcopenshell
import ifcopenshell.api.aggregate
import ifcopenshell.api.context
import ifcopenshell.api.feature
import ifcopenshell.api.geometry
import ifcopenshell.api.material
import ifcopenshell.api.project
import ifcopenshell.api.pset
import ifcopenshell.api.root
import ifcopenshell.api.spatial
import ifcopenshell.api.type
import ifcopenshell.api.unit
import ifcopenshell.util.unit

MAX_SOURCE_BYTES = 32 * 1024 * 1024
MAX_PRODUCTS = 100_000
MAX_PROPERTY_SETS = 4_096
MAX_PROPERTIES_PER_SET = 256
MAX_PROPERTY_TEXT = 16_384
MAX_EXCHANGE_PAYLOAD_BYTES = 64 * 1024
MAX_CLASSIFICATIONS = 128
MAX_CLASSIFICATION_REFERENCES = 4096
MAX_CLASSIFICATION_ASSIGNMENTS_PER_ENTITY = 32
MAX_CLASSIFICATION_TEXT = 512
MAX_PROFILE_POINTS = 4_096
MAX_COMPONENT_SOLIDS = 256
MAX_RELATIONSHIPS = 50_000
MAX_SEMANTIC_ITEMS = 4_096
MAX_SEMANTIC_DEPTH = 12
MAX_SEMANTIC_TEXT = 2_048
MAX_SEMANTIC_PAYLOAD_BYTES = 512 * 1024


def validate_semantic_value(value, depth=0):
    if depth > MAX_SEMANTIC_DEPTH:
        raise ValueError(f"IFC semantics exceed maximum depth {MAX_SEMANTIC_DEPTH}")
    if isinstance(value, str):
        if len(value) > MAX_SEMANTIC_TEXT or "\x00" in value:
            raise ValueError(f"IFC semantic text exceeds {MAX_SEMANTIC_TEXT} characters")
    elif isinstance(value, list):
        if len(value) > MAX_SEMANTIC_ITEMS:
            raise ValueError(f"IFC semantic list exceeds {MAX_SEMANTIC_ITEMS} items")
        for item in value:
            validate_semantic_value(item, depth + 1)
    elif isinstance(value, dict):
        if len(value) > MAX_SEMANTIC_ITEMS:
            raise ValueError(f"IFC semantic object exceeds {MAX_SEMANTIC_ITEMS} fields")
        for key, item in value.items():
            if not isinstance(key, str) or not key or len(key) > 128:
                raise ValueError("IFC semantic field name is invalid")
            validate_semantic_value(item, depth + 1)
    elif value is not None and not isinstance(value, (bool, int, float)):
        raise ValueError("IFC semantic value has an unsupported type")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("IFC semantic number must be finite")


def semantic_id(item, label):
    if not isinstance(item, dict):
        raise ValueError(f"Malformed {label}")
    return bounded_text(item.get("id"), f"{label} id")


def validate_property_sets(items):
    if not isinstance(items, list) or len(items) > MAX_PROPERTY_SETS:
        raise ValueError(f"Property-set count exceeds {MAX_PROPERTY_SETS}")
    seen = set()
    for index, item in enumerate(items):
        if not isinstance(item, dict):
            raise ValueError(f"Property set {index + 1} is malformed")
        identity = item.get("id")
        name = item.get("name")
        properties = item.get("properties", {})
        if not isinstance(identity, str) or not identity.strip() or identity in seen:
            raise ValueError(f"Invalid or duplicate property-set identity at index {index + 1}")
        if not isinstance(name, str) or not name.strip() or len(name) > MAX_CLASSIFICATION_TEXT:
            raise ValueError(f"Invalid property-set name for {identity}")
        if not isinstance(properties, dict) or len(properties) > MAX_PROPERTIES_PER_SET:
            raise ValueError(f"Property set {identity} exceeds {MAX_PROPERTIES_PER_SET} properties")
        for key, value in properties.items():
            if not isinstance(key, str) or not key.strip() or len(key) > MAX_CLASSIFICATION_TEXT:
                raise ValueError(f"Invalid property name in {identity}")
            if not isinstance(value, (str, int, float, bool)) or (isinstance(value, str) and len(value) > MAX_PROPERTY_TEXT):
                raise ValueError(f"Unsupported or oversized property {identity}.{key}")
            if isinstance(value, float) and not math.isfinite(value):
                raise ValueError(f"Non-finite property {identity}.{key}")
        seen.add(identity)


def bounded_text(value, field):
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_CLASSIFICATION_TEXT:
        raise ValueError(f"Invalid classification {field}; expected 1..{MAX_CLASSIFICATION_TEXT} characters")
    return value.strip()


def placement(x: float, y: float, z: float, angle: float = 0.0) -> list[list[float]]:
    return [
        [math.cos(angle), -math.sin(angle), 0.0, x],
        [math.sin(angle), math.cos(angle), 0.0, y],
        [0.0, 0.0, 1.0, z],
        [0.0, 0.0, 0.0, 1.0],
    ]


def stable_global_id(project_id: str, entity_id: str, role: str) -> str:
    """Return a stable IFC GUID without exposing internal IDs as the GUID format."""
    value = uuid.uuid5(uuid.NAMESPACE_URL, f"formai:{project_id}:{role}:{entity_id}")
    return ifcopenshell.guid.compress(value.hex)


def set_identity(entity, project_id: str, entity_id: str, role: str) -> None:
    entity.GlobalId = stable_global_id(project_id, entity_id, role)


def assign_body(model, product, representation, matrix, storey=None) -> None:
    ifcopenshell.api.geometry.assign_representation(model, product=product, representation=representation)
    ifcopenshell.api.geometry.edit_object_placement(model, product=product, matrix=matrix)
    if storey is not None:
        ifcopenshell.api.spatial.assign_container(model, relating_structure=storey, products=[product])


def assign_property_sets(model, product, property_set_ids, property_sets) -> None:
    for property_set_id in property_set_ids or []:
        source = property_sets.get(property_set_id)
        if source is None:
            raise ValueError(f"Unknown property set {property_set_id}")
        pset = ifcopenshell.api.pset.add_pset(model, product=product, name=source["name"])
        pset.Description = source["id"]
        ifcopenshell.api.pset.edit_pset(
            model, pset=pset, properties=source.get("properties", {})
        )


def assign_classifications(model, product, item, classification_references, project_id) -> None:
    reference_ids = item.get("classificationReferenceIds", [])
    if not isinstance(reference_ids, list) or len(reference_ids) > MAX_CLASSIFICATION_ASSIGNMENTS_PER_ENTITY:
        raise ValueError(f"Classification assignments for {item.get('id')} exceed the supported limit")
    if len(set(reference_ids)) != len(reference_ids):
        raise ValueError(f"Duplicate classification assignment on {item.get('id')}")
    for reference_id in sorted(reference_ids):
        reference = classification_references.get(reference_id)
        if reference is None:
            raise ValueError(f"Unknown classification reference {reference_id}")
        relation = model.create_entity(
            "IfcRelAssociatesClassification",
            GlobalId=stable_global_id(project_id, f"{item['id']}:{reference_id}", "classification-assignment"),
            Name=f"Classification {reference_id}",
            RelatedObjects=[product],
            RelatingClassification=reference,
        )
        if relation is None:
            raise ValueError(f"Could not assign classification reference {reference_id}")


def assign_bim_semantics(model, product, item, bim_types, property_sets, classification_references, project_id) -> None:
    type_id = item.get("typeId")
    if type_id:
        if type_id not in bim_types:
            raise ValueError(f"Unknown BIM type {type_id}")
        expected_type = f"{product.is_a()}Type"
        if bim_types[type_id].is_a() != expected_type:
            raise ValueError(
                f"BIM type {type_id} is {bim_types[type_id].is_a()}, expected {expected_type}"
            )
        ifcopenshell.api.type.assign_type(
            model, related_objects=[product], relating_type=bim_types[type_id]
        )
    assign_property_sets(model, product, item.get("propertySetIds", []), property_sets)
    assign_classifications(model, product, item, classification_references, project_id)


def assign_roundtrip_data(model, product, kind: str, item: dict) -> None:
    payload = {
        key: value
        for key, value in item.items()
        if key not in ("id", "name", "levelId", "typeId", "propertySetIds", "classificationReferenceIds")
    }
    encoded_payload = json.dumps(payload, separators=(",", ":"), sort_keys=True)
    if len(encoded_payload.encode("utf-8")) > MAX_EXCHANGE_PAYLOAD_BYTES:
        raise ValueError(f"Exchange payload for {item.get('id')} exceeds {MAX_EXCHANGE_PAYLOAD_BYTES} bytes")
    pset = ifcopenshell.api.pset.add_pset(
        model, product=product, name="Pset_FORMAIExchange"
    )
    ifcopenshell.api.pset.edit_pset(
        model,
        pset=pset,
        properties={
            "EntityId": item["id"],
            "EntityKind": kind,
            "Payload": encoded_payload,
        },
    )


def add_proxy(model, body, storeys, project_id, item, kind, property_sets, classification_references, definition=None):
    source = definition or item
    solids = source.get("solids") if definition else [source]
    if not isinstance(solids, list) or not solids or len(solids) > MAX_COMPONENT_SOLIDS:
        raise ValueError(f"{kind} {item.get('id')} has an invalid solid count")
    product = ifcopenshell.api.root.create_entity(
        model, ifc_class="IfcBuildingElementProxy", predefined_type="USERDEFINED", name=item["name"]
    )
    product.Tag = item["id"]
    set_identity(product, project_id, item["id"], kind)
    assign_property_sets(model, product, item.get("propertySetIds", []), property_sets)
    assign_classifications(model, product, item, classification_references, project_id)
    exchange_item = dict(item)
    if definition:
        exchange_item["__definition"] = definition
    assign_roundtrip_data(model, product, kind, exchange_item)
    representations = []
    for solid in solids:
        profile = solid.get("profile")
        height = solid.get("height")
        if (not isinstance(profile, list) or len(profile) < 3 or len(profile) > MAX_PROFILE_POINTS
                or not isinstance(height, (int, float)) or not math.isfinite(height) or height <= 0):
            raise ValueError(f"{kind} {item.get('id')} has invalid extrusion geometry")
        points = []
        for point in profile:
            if (not isinstance(point, list) or len(point) != 3
                    or any(not isinstance(value, (int, float)) or not math.isfinite(value) for value in point)):
                raise ValueError(f"{kind} {item.get('id')} has invalid profile coordinates")
            points.append((float(point[0]), float(point[2])))
        part = ifcopenshell.api.geometry.add_slab_representation(
            model, context=body, depth=float(height), polyline=points
        )
        if definition and float(profile[0][1]):
            # A component part keeps its own height above the component.
            lift = float(profile[0][1]) / ifcopenshell.util.unit.calculate_unit_scale(model)
            for extrusion in part.Items:
                extrusion.Position = model.create_entity(
                    "IfcAxis2Placement3D",
                    Location=model.create_entity("IfcCartesianPoint", Coordinates=(0.0, 0.0, lift)),
                )
        representations.append(part)
    representation = representations[0]
    if len(representations) > 1:
        representation.Items = tuple(item for rep in representations for item in rep.Items)
        for extra in representations[1:]:
            model.remove(extra)
    # A direct solid keeps its height above the level in its flat profile.
    position = item.get("position") or [0, 0 if definition else item["profile"][0][1], 0]
    scale = item.get("scale", [1, 1, 1])
    if definition and scale != [1, 1, 1]:
        raise ValueError(f"Component instance {item.get('id')} requires unsupported non-unit scale")
    storey = storeys[item["levelId"]]
    assign_body(
        model, product, representation,
        placement(float(position[0]), float(position[2]), storey.Elevation + float(position[1]), float(item.get("rotation", 0))),
        storey,
    )


def export_extended_semantics(model, project, data, project_id):
    keys = (
        "spatialHierarchy", "propertyTemplates", "quantityMappings", "zones", "groups",
        "distributionSystems", "materialAssociations", "baseQuantities", "documents",
        "ownerMetadata", "schedules",
    )
    semantics = {key: data.get(key, [] if key not in ("spatialHierarchy", "ownerMetadata") else {}) for key in keys}
    validate_semantic_value(semantics)
    encoded = json.dumps(semantics, sort_keys=True, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > MAX_SEMANTIC_PAYLOAD_BYTES:
        raise ValueError(f"IFC semantic payload exceeds {MAX_SEMANTIC_PAYLOAD_BYTES} bytes")
    relationship_count = sum(len(semantics[key]) for key in keys if isinstance(semantics[key], list))
    if relationship_count > MAX_RELATIONSHIPS:
        raise ValueError(f"IFC semantic relations exceed {MAX_RELATIONSHIPS}")
    pset = ifcopenshell.api.pset.add_pset(model, product=project, name="Pset_FORMAIProjectSemantics")
    ifcopenshell.api.pset.edit_pset(model, pset=pset, properties={"Payload": encoded})

    groups = []
    for key, ifc_class in (("zones", "IfcZone"), ("groups", "IfcGroup"), ("distributionSystems", "IfcDistributionSystem")):
        for item in sorted(semantics[key], key=lambda value: semantic_id(value, key)):
            identity = semantic_id(item, key)
            entity = ifcopenshell.api.root.create_entity(model, ifc_class=ifc_class, name=item.get("name") or identity)
            set_identity(entity, project_id, identity, key)
            groups.append(entity)
            if key == "distributionSystems":
                ports = item.get("ports", [])
                if not isinstance(ports, list) or len(ports) > MAX_SEMANTIC_ITEMS:
                    raise ValueError("Distribution-system ports exceed the supported limit")
                port_entities = []
                port_by_id = {}
                for port in sorted(ports, key=lambda value: semantic_id(value, "port")):
                    port_id = semantic_id(port, "port")
                    port_entity = ifcopenshell.api.root.create_entity(model, ifc_class="IfcDistributionPort", name=port.get("name") or port_id)
                    set_identity(port_entity, project_id, port_id, "distribution-port")
                    direction = port.get("flowDirection")
                    if direction not in (None, "SOURCE", "SINK", "SOURCEANDSINK", "NOTDEFINED"):
                        raise ValueError(f"Unsupported flow direction for port {port_id}")
                    if direction:
                        port_entity.FlowDirection = direction
                    port_entities.append(port_entity)
                    port_by_id[port_id] = port_entity
                if port_entities:
                    model.create_entity("IfcRelAssignsToGroup", GlobalId=stable_global_id(project_id, identity, "system-ports"), RelatedObjects=port_entities, RelatingGroup=entity)
                connected = set()
                for port in ports:
                    port_id = semantic_id(port, "port")
                    targets = port.get("connectedPortIds", [])
                    if not isinstance(targets, list) or len(targets) > 64:
                        raise ValueError(f"Port {port_id} connections exceed the supported limit")
                    for target_id in sorted(targets):
                        if target_id not in port_by_id or target_id == port_id:
                            raise ValueError(f"Unknown or self-connected port {target_id}")
                        pair = tuple(sorted((port_id, target_id)))
                        if pair in connected:
                            continue
                        connected.add(pair)
                        model.create_entity("IfcRelConnectsPorts", GlobalId=stable_global_id(project_id, f"{pair[0]}:{pair[1]}", "port-connection"), RelatingPort=port_by_id[pair[0]], RelatedPort=port_by_id[pair[1]])
    if groups:
        model.create_entity("IfcRelDeclares", GlobalId=stable_global_id(project_id, project_id, "declared-groups"), RelatingContext=project, RelatedDefinitions=groups)

    for item in sorted(semantics["documents"], key=lambda value: semantic_id(value, "document")):
        identity = semantic_id(item, "document")
        information = model.create_entity("IfcDocumentInformation", Identification=identity, Name=item.get("name") or identity)
        reference = model.create_entity("IfcDocumentReference", Identification=identity, Name=item.get("name") or identity, Location=item.get("location"), ReferencedDocument=information)
        model.create_entity("IfcRelAssociatesDocument", GlobalId=stable_global_id(project_id, identity, "document"), RelatedObjects=[project], RelatingDocument=reference)

    for schedule in sorted(semantics["schedules"], key=lambda value: semantic_id(value, "schedule")):
        schedule_id = semantic_id(schedule, "schedule")
        work_schedule = ifcopenshell.api.root.create_entity(model, ifc_class="IfcWorkSchedule", name=schedule.get("name") or schedule_id)
        set_identity(work_schedule, project_id, schedule_id, "schedule")
        tasks = schedule.get("tasks", [])
        if not isinstance(tasks, list) or len(tasks) > MAX_SEMANTIC_ITEMS:
            raise ValueError("Schedule tasks exceed the supported limit")
        task_entities = []
        for task in sorted(tasks, key=lambda value: semantic_id(value, "task")):
            task_id = semantic_id(task, "task")
            entity = ifcopenshell.api.root.create_entity(model, ifc_class="IfcTask", name=task.get("name") or task_id)
            set_identity(entity, project_id, task_id, "task")
            entity.Identification = task_id
            task_entities.append(entity)
        if task_entities:
            model.create_entity("IfcRelAssignsToControl", GlobalId=stable_global_id(project_id, schedule_id, "schedule-tasks"), RelatedObjects=task_entities, RelatingControl=work_schedule)
        task_by_id = {task["id"]: entity for task, entity in zip(sorted(tasks, key=lambda value: semantic_id(value, "task")), task_entities)}
        sequence_count = 0
        for task in tasks:
            task_id = semantic_id(task, "task")
            predecessors = task.get("predecessorIds", [])
            if not isinstance(predecessors, list) or len(predecessors) > MAX_SEMANTIC_ITEMS:
                raise ValueError(f"Task {task_id} predecessors exceed the supported limit")
            for predecessor_id in sorted(predecessors):
                if predecessor_id not in task_by_id or predecessor_id == task_id:
                    raise ValueError(f"Unknown or self-referencing predecessor {predecessor_id}")
                sequence_count += 1
                if sequence_count > MAX_RELATIONSHIPS:
                    raise ValueError(f"IFC semantic relations exceed {MAX_RELATIONSHIPS}")
                model.create_entity("IfcRelSequence", GlobalId=stable_global_id(project_id, f"{predecessor_id}:{task_id}", "task-sequence"), RelatingProcess=task_by_id[predecessor_id], RelatedProcess=task_by_id[task_id])


def export_project(input_path: Path, output_path: Path) -> None:
    if not input_path.is_file() or input_path.stat().st_size > MAX_SOURCE_BYTES:
        raise ValueError("Project source is missing or exceeds the 32 MiB limit")
    data = json.loads(input_path.read_text(encoding="utf-8"))
    if data.get("schemaVersion") not in (1, 2, 3):
        raise ValueError("Unsupported project schema version")
    data.setdefault("slabs", [])
    data.setdefault("roofs", [])
    data.setdefault("openings", [])
    data.setdefault("rooms", [])
    data.setdefault("stairs", [])
    data.setdefault("grids", [])
    data.setdefault("columns", [])
    data.setdefault("beams", [])
    data.setdefault("directSolids", [])
    data.setdefault("componentDefinitions", [])
    data.setdefault("componentInstances", [])
    data.setdefault("bimTypes", [])
    data.setdefault("propertySets", [])
    data.setdefault("classifications", [])
    data.setdefault("classificationReferences", [])
    validate_property_sets(data["propertySets"])
    product_count = sum(len(data[collection]) for collection in (
        "walls", "slabs", "roofs", "openings", "rooms", "stairs",
        "grids", "columns", "beams", "directSolids", "componentInstances",
    ))
    if product_count > MAX_PRODUCTS:
        raise ValueError(f"Product count exceeds {MAX_PRODUCTS}")
    if len(data["classifications"]) > MAX_CLASSIFICATIONS:
        raise ValueError(f"Classification count exceeds {MAX_CLASSIFICATIONS}")
    if len(data["classificationReferences"]) > MAX_CLASSIFICATION_REFERENCES:
        raise ValueError(f"Classification reference count exceeds {MAX_CLASSIFICATION_REFERENCES}")
    legacy_level = data["level"]
    data.setdefault("levels", [legacy_level])
    for collection in (
        "walls", "slabs", "roofs", "openings", "rooms", "stairs",
        "grids", "columns", "beams", "directSolids", "componentInstances",
    ):
        for item in data[collection]:
            item.setdefault("levelId", legacy_level["id"])

    project_id = data["id"]
    model = ifcopenshell.api.project.create_file(version="IFC4")
    hierarchy = data.get("spatialHierarchy") or {}
    hierarchy_site = hierarchy.get("site") or {}
    hierarchy_building = hierarchy.get("building") or {}
    project = ifcopenshell.api.root.create_entity(model, ifc_class="IfcProject", name=data["name"])
    project.LongName = project_id
    set_identity(project, project_id, hierarchy.get("projectId", project_id), "project")
    ifcopenshell.api.unit.assign_unit(model)
    model_context = ifcopenshell.api.context.add_context(model, context_type="Model")
    body = ifcopenshell.api.context.add_context(model, context_type="Model", context_identifier="Body", target_view="MODEL_VIEW", parent=model_context)
    site = ifcopenshell.api.root.create_entity(model, ifc_class="IfcSite", name=hierarchy_site.get("name", "Site"))
    building = ifcopenshell.api.root.create_entity(model, ifc_class="IfcBuilding", name=hierarchy_building.get("name", data["name"]))
    site.LongName = hierarchy_site.get("id", project_id)
    building.LongName = hierarchy_building.get("id", project_id)
    set_identity(site, project_id, hierarchy_site.get("id", project_id), "site")
    set_identity(building, project_id, hierarchy_building.get("id", project_id), "building")
    property_sets = {item["id"]: item for item in data["propertySets"]}
    if len(property_sets) != len(data["propertySets"]):
        raise ValueError("Duplicate property-set identity")
    component_definitions = {item["id"]: item for item in data["componentDefinitions"]}
    if len(component_definitions) != len(data["componentDefinitions"]):
        raise ValueError("Duplicate component-definition identity")
    bim_types = {}
    for source_type in data["bimTypes"]:
        if source_type["id"] in bim_types:
            raise ValueError(f"Duplicate BIM type {source_type['id']}")
        ifc_type = ifcopenshell.api.root.create_entity(
            model, ifc_class=source_type["ifcClass"], name=source_type["name"]
        )
        set_identity(ifc_type, project_id, source_type["id"], "type")
        ifc_type.Tag = source_type["id"]
        assign_property_sets(
            model, ifc_type, source_type.get("propertySetIds", []), property_sets
        )
        layers = source_type.get("layers", [])
        if layers:
            layer_set = ifcopenshell.api.material.add_material_set(
                model, name=source_type["name"], set_type="IfcMaterialLayerSet"
            )
            for layer in layers:
                material = ifcopenshell.api.material.add_material(
                    model, name=layer["material"]
                )
                ifc_layer = ifcopenshell.api.material.add_layer(
                    model, layer_set=layer_set, material=material, name=layer["name"]
                )
                ifc_layer.LayerThickness = layer["thickness"] * 1000
            ifcopenshell.api.material.assign_material(
                model, products=[ifc_type], type="IfcMaterialLayerSet", material=layer_set
            )
        bim_types[source_type["id"]] = ifc_type
    storeys = {}
    for level in sorted(data["levels"], key=lambda item: item["elevation"]):
        storey = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcBuildingStorey", name=level["name"]
        )
        storey.LongName = level["id"]
        set_identity(storey, project_id, level["id"], "level")
        storey.Elevation = level["elevation"]
        storeys[level["id"]] = storey
    ifcopenshell.api.aggregate.assign_object(model, relating_object=project, products=[site])
    ifcopenshell.api.aggregate.assign_object(model, relating_object=site, products=[building])
    ifcopenshell.api.aggregate.assign_object(model, relating_object=building, products=list(storeys.values()))
    export_extended_semantics(model, project, data, project_id)

    classifications = {}
    for source in sorted(data["classifications"], key=lambda item: item["id"]):
        classification_id = bounded_text(source.get("id"), "id")
        if classification_id in classifications:
            raise ValueError(f"Duplicate classification {classification_id}")
        classifications[classification_id] = model.create_entity(
            "IfcClassification",
            Source=bounded_text(source["source"], "source") if source.get("source") else None,
            Edition=bounded_text(source["edition"], "edition") if source.get("edition") else None,
            Name=bounded_text(source.get("name"), "name"),
            Description=f"FORMAI_ID:{classification_id}",
        )
    classification_references = {}
    for source in sorted(data["classificationReferences"], key=lambda item: item["id"]):
        reference_id = bounded_text(source.get("id"), "reference id")
        if reference_id in classification_references:
            raise ValueError(f"Duplicate classification reference {reference_id}")
        classification = classifications.get(source.get("classificationId"))
        if classification is None:
            raise ValueError(f"Unknown classification {source.get('classificationId')}")
        classification_references[reference_id] = model.create_entity(
            "IfcClassificationReference",
            Identification=bounded_text(source.get("identification"), "identification"),
            Name=bounded_text(source.get("name"), "reference name"),
            ReferencedSource=classification,
            Description=f"FORMAI_ID:{reference_id}",
        )

    for level_id, axes in {
        level["id"]: [axis for axis in data["grids"] if axis["levelId"] == level["id"]]
        for level in data["levels"]
    }.items():
        if not axes:
            continue
        grid = ifcopenshell.api.root.create_entity(
            model, ifc_class="IfcGrid", name=f"Structural grid - {storeys[level_id].Name}"
        )
        set_identity(grid, project_id, level_id, "grid")
        assign_roundtrip_data(
            model,
            grid,
            "gridGroup",
            {"id": f"grid-{level_id}", "axes": axes, "levelId": level_id},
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
        set_identity(column, project_id, item["id"], "column")
        assign_bim_semantics(model, column, item, bim_types, property_sets, classification_references, project_id)
        assign_roundtrip_data(model, column, "column", item)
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
            placement(item["position"][0], item["position"][2], storey.Elevation + item["position"][1]),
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
        set_identity(beam, project_id, item["id"], "beam")
        assign_bim_semantics(model, beam, item, bim_types, property_sets, classification_references, project_id)
        assign_roundtrip_data(model, beam, "beam", item)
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
        set_identity(wall, project_id, item["id"], "wall")
        assign_bim_semantics(model, wall, item, bim_types, property_sets, classification_references, project_id)
        assign_roundtrip_data(model, wall, "wall", item)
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
        set_identity(slab, project_id, item["id"], "slab")
        assign_bim_semantics(model, slab, item, bim_types, property_sets, classification_references, project_id)
        assign_roundtrip_data(model, slab, "slab", item)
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
        set_identity(roof, project_id, item["id"], "roof")
        assign_bim_semantics(model, roof, item, bim_types, property_sets, classification_references, project_id)
        assign_roundtrip_data(model, roof, "roof", item)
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
        set_identity(space, project_id, item["id"], "space")
        assign_classifications(model, space, item, classification_references, project_id)
        assign_roundtrip_data(model, space, "room", item)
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
        quantities = ifcopenshell.api.pset.add_qto(
            model, product=space, name="Qto_SpaceBaseQuantities"
        )
        ifcopenshell.api.pset.edit_qto(
            model,
            qto=quantities,
            properties={"GrossFloorArea": item["area"], "Perimeter": item["perimeter"]},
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
        set_identity(opening, project_id, item["id"], "void")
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
        set_identity(filling, project_id, item["id"], item["type"])
        assign_bim_semantics(model, filling, item, bim_types, property_sets, classification_references, project_id)
        assign_roundtrip_data(model, filling, "opening", item)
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
        set_identity(stair, project_id, item["id"], "stair")
        assign_bim_semantics(model, stair, item, bim_types, property_sets, classification_references, project_id)
        assign_roundtrip_data(model, stair, "stair", item)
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

    for item in data["directSolids"]:
        add_proxy(model, body, storeys, project_id, item, "directSolid", property_sets, classification_references)

    for item in data["componentInstances"]:
        definition = component_definitions.get(item.get("definitionId"))
        if definition is None:
            raise ValueError(f"Unknown component definition {item.get('definitionId')}")
        add_proxy(model, body, storeys, project_id, item, "componentInstance", property_sets, classification_references, definition)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    model.write(str(output_path))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: export_ifc.py <project.json> <output.ifc>")
    export_project(Path(sys.argv[1]), Path(sys.argv[2]))
