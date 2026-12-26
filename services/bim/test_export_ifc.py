import json
import tempfile
import unittest
from pathlib import Path

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.placement

from export_ifc import export_project, stable_global_id
from import_ifc import import_project


class ExportIfcTest(unittest.TestCase):
    def test_exports_architectural_elements_and_relationships(self):
        project = {
            "schemaVersion": 2,
            "id": "test",
            "name": "Test House",
            "units": "metric",
            "level": {"id": "ground", "name": "Ground floor", "elevation": 0},
            "levels": [
                {"id": "ground", "name": "Ground floor", "elevation": 0},
                {"id": "upper", "name": "Upper floor", "elevation": 3},
            ],
            "activeLevelId": "ground",
            "propertySets": [
                {"id": "pset-fire", "name": "Pset_WallCommon", "properties": {"FireRating": "REI60", "LoadBearing": True}}
            ],
            "bimTypes": [
                {"id": "wall-type-200", "name": "200 mm fire wall", "ifcClass": "IfcWallType", "layers": [{"name": "Core", "thickness": 0.2, "material": "Concrete"}], "propertySetIds": ["pset-fire"]}
            ],
            "walls": [
                {"id": "w1", "name": "Wall 1", "start": [0, 0, 0], "end": [6, 0, 0], "height": 3, "thickness": 0.2, "material": "plaster", "levelId": "ground", "typeId": "wall-type-200", "propertySetIds": ["pset-fire"]},
                {"id": "w2", "name": "Wall 2", "start": [0, 0, 0], "end": [6, 0, 0], "height": 3, "thickness": 0.2, "material": "plaster", "levelId": "upper"},
            ],
            "slabs": [
                {"id": "s1", "name": "Slab 1", "start": [0, 0, 0], "end": [6, 0, 4], "thickness": 0.18, "material": "concrete", "levelId": "ground"}
            ],
            "roofs": [
                {
                    "id": "r1",
                    "name": "Gable roof",
                    "start": [0, 0, 0],
                    "end": [6, 0, 4],
                    "baseElevation": 3,
                    "thickness": 0.18,
                    "rise": 1.5,
                    "gableAxis": "x",
                    "material": "timber",
                    "levelId": "upper",
                }
            ],
            "rooms": [
                {
                    "id": "room-1",
                    "name": "Living Room",
                    "signature": "room-signature",
                    "boundary": [[0, 0, 0], [6, 0, 0], [6, 0, 4], [0, 0, 4]],
                    "area": 24,
                    "perimeter": 20,
                    "finish": "timber",
                    "levelId": "ground",
                }
            ],
            "openings": [
                {"id": "d1", "name": "Door 1", "type": "door", "hostWallId": "w1", "offset": 2, "width": 0.9, "height": 2.1, "sillHeight": 0, "levelId": "ground"},
                {"id": "win1", "name": "Window 1", "type": "window", "hostWallId": "w2", "offset": 4, "width": 1.2, "height": 1.2, "sillHeight": 0.9, "levelId": "upper"},
            ],
            "grids": [
                {"id": "g1", "name": "1", "start": [0, 0, -2], "end": [0, 0, 6], "levelId": "ground"},
                {"id": "g2", "name": "A", "start": [-2, 0, 0], "end": [8, 0, 0], "levelId": "ground"},
            ],
            "columns": [
                {"id": "c1", "name": "Column 1", "position": [0, 0, 0], "width": 0.4, "depth": 0.4, "height": 3, "material": "concrete", "levelId": "ground"}
            ],
            "beams": [
                {"id": "b1", "name": "Beam 1", "start": [0, 0, 0], "end": [6, 0, 0], "width": 0.3, "depth": 0.5, "elevation": 3, "material": "steel", "levelId": "upper"}
            ],
            "stairs": [
                {
                    "id": "stair-1",
                    "name": "Main stair",
                    "start": [1, 0, 1],
                    "end": [4, 0, 1],
                    "width": 1,
                    "height": 3,
                    "riserCount": 17,
                    "treadDepth": 0.176,
                    "material": "timber",
                    "levelId": "ground",
                    "targetLevelId": "upper",
                }
            ],
            "updatedAt": "2026-01-01T00:00:00Z",
        }
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "project.json"
            output = Path(directory) / "project.ifc"
            source.write_text(json.dumps(project), encoding="utf-8")
            export_project(source, output)
            model = ifcopenshell.open(output)
            self.assertEqual(model.schema, "IFC4")
            storeys = {storey.LongName: storey for storey in model.by_type("IfcBuildingStorey")}
            self.assertEqual(set(storeys), {"ground", "upper"})
            self.assertEqual(storeys["ground"].Elevation, 0)
            self.assertEqual(storeys["upper"].Elevation, 3)
            self.assertEqual(len(model.by_type("IfcWall")), 2)
            self.assertEqual(len(model.by_type("IfcSlab")), 3)
            self.assertEqual(len(model.by_type("IfcRoof")), 1)
            roof = model.by_type("IfcRoof")[0]
            self.assertEqual(len(roof.IsDecomposedBy[0].RelatedObjects), 2)
            self.assertTrue(all(slab.PredefinedType == "ROOF" for slab in roof.IsDecomposedBy[0].RelatedObjects))
            directions = [
                slab.Representation.Representations[0].Items[0].ExtrudedDirection.DirectionRatios
                for slab in roof.IsDecomposedBy[0].RelatedObjects
            ]
            self.assertEqual(len({tuple(round(value, 5) for value in direction) for direction in directions}), 2)
            self.assertEqual(len(model.by_type("IfcDoor")), 1)
            self.assertEqual(len(model.by_type("IfcWindow")), 1)
            self.assertEqual(len(model.by_type("IfcGrid")), 1)
            grid = model.by_type("IfcGrid")[0]
            self.assertEqual({axis.AxisTag for axis in (*grid.UAxes, *grid.VAxes)}, {"1", "A"})
            self.assertEqual(len(model.by_type("IfcColumn", include_subtypes=False)), 1)
            self.assertEqual(len(model.by_type("IfcBeam", include_subtypes=False)), 1)
            products = {
                product.Tag: product
                for ifc_class in (
                    "IfcWall", "IfcSlab", "IfcRoof", "IfcDoor", "IfcWindow",
                    "IfcStair", "IfcColumn", "IfcBeam",
                )
                for product in model.by_type(ifc_class, include_subtypes=False)
                if product.Tag
            }
            expected_storeys = {
                "w1": "ground",
                "w2": "upper",
                "s1": "ground",
                "r1": "upper",
                "d1": "ground",
                "win1": "upper",
                "stair-1": "ground",
                "c1": "ground",
                "b1": "upper",
            }
            for tag, level_id in expected_storeys.items():
                self.assertEqual(products[tag].ContainedInStructure[0].RelatingStructure, storeys[level_id])
            self.assertEqual(products["w1"].ObjectPlacement.RelativePlacement.Location.Coordinates[2], 0)
            self.assertEqual(products["w2"].ObjectPlacement.RelativePlacement.Location.Coordinates[2], 3000)
            self.assertEqual(len(model.by_type("IfcSpace")), 1)
            space = model.by_type("IfcSpace")[0]
            self.assertTrue(space.Decomposes)
            self.assertEqual(space.Decomposes[0].RelatingObject, storeys["ground"])
            self.assertTrue(space.IsDefinedBy)
            quantities = model.by_type("IfcElementQuantity")
            self.assertEqual(len(quantities), 1)
            self.assertEqual(quantities[0].Name, "Qto_SpaceBaseQuantities")
            quantity_values = {quantity.Name: quantity[3] for quantity in quantities[0].Quantities}
            self.assertEqual(quantity_values, {"GrossFloorArea": 24.0, "Perimeter": 20.0})
            self.assertEqual(len(model.by_type("IfcStair")), 1)
            self.assertEqual(len(model.by_type("IfcStairFlight")), 1)
            stair = model.by_type("IfcStair")[0]
            flight = model.by_type("IfcStairFlight")[0]
            self.assertIn(flight, stair.IsDecomposedBy[0].RelatedObjects)
            self.assertEqual(flight.NumberOfRisers, 17)
            self.assertEqual(flight.NumberOfTreads, 16)
            self.assertAlmostEqual(flight.RiserHeight, 3 / 17)
            self.assertAlmostEqual(flight.TreadLength, 0.176)
            self.assertEqual(len(model.by_type("IfcOpeningElement")), 2)
            self.assertEqual(len(model.by_type("IfcRelVoidsElement")), 2)
            self.assertEqual(len(model.by_type("IfcRelFillsElement")), 2)
            wall = products["w1"]
            self.assertEqual(wall.GlobalId, stable_global_id("test", "w1", "wall"))
            self.assertEqual(wall.IsTypedBy[0].RelatingType.Tag, "wall-type-200")
            layer_set = wall.IsTypedBy[0].RelatingType.HasAssociations[0].RelatingMaterial
            self.assertEqual(layer_set.MaterialLayers[0].LayerThickness, 200)

    def test_round_trip_preserves_supported_identity_and_relationships(self):
        project = {
            "schemaVersion": 2,
            "id": "roundtrip-project",
            "name": "Round-trip",
            "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0},
            "levels": [{"id": "ground", "name": "Ground", "elevation": 0}],
            "activeLevelId": "ground",
            "propertySets": [{"id": "pset-acoustic", "name": "FORMAI_Acoustic", "properties": {"Rw": 52}}],
            "classifications": [{"id": "uniclass", "name": "Uniclass test subset", "source": "Synthetic", "edition": "2026"}],
            "classificationReferences": [{"id": "uniclass-wall", "classificationId": "uniclass", "identification": "Ss_25_10", "name": "Wall systems"}],
            "bimTypes": [{"id": "wall-type", "name": "Layered wall", "ifcClass": "IfcWallType", "layers": [{"name": "Core", "thickness": 0.2, "material": "Concrete"}], "propertySetIds": ["pset-acoustic"]}],
            "walls": [{"id": "wall-1", "name": "Host wall", "start": [0, 0, 0], "end": [5, 0, 0], "height": 3, "thickness": 0.2, "material": "concrete", "levelId": "ground", "typeId": "wall-type", "propertySetIds": ["pset-acoustic"], "classificationReferenceIds": ["uniclass-wall"]}],
            "slabs": [{"id": "slab-1", "name": "Floor", "start": [0, 0, 0], "end": [5, 0, 4], "thickness": 0.2, "material": "concrete", "levelId": "ground"}],
            "roofs": [{"id": "roof-1", "name": "Roof", "start": [0, 0, 0], "end": [5, 0, 4], "baseElevation": 3, "thickness": 0.15, "rise": 1, "gableAxis": "x", "material": "timber", "levelId": "ground"}],
            "openings": [{"id": "door-1", "name": "Door", "type": "door", "hostWallId": "wall-1", "offset": 2, "width": 0.9, "height": 2.1, "sillHeight": 0, "levelId": "ground"}],
            "rooms": [], "stairs": [], "grids": [],
            "columns": [{"id": "column-1", "name": "Column", "position": [1, 0, 1], "width": 0.4, "depth": 0.4, "height": 3, "material": "concrete", "levelId": "ground"}],
            "beams": [{"id": "beam-1", "name": "Beam", "start": [0, 0, 0], "end": [5, 0, 0], "width": 0.3, "depth": 0.5, "elevation": 3, "material": "steel", "levelId": "ground"}],
            "updatedAt": "2026-01-01T00:00:00Z",
        }
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "project.json"
            ifc = Path(directory) / "project.ifc"
            imported_path = Path(directory) / "imported.json"
            source.write_text(json.dumps(project), encoding="utf-8")
            export_project(source, ifc)
            import_project(ifc, imported_path)
            imported = json.loads(imported_path.read_text(encoding="utf-8"))
            for key in ("walls", "slabs", "roofs", "openings", "columns", "beams"):
                self.assertEqual([item["id"] for item in imported[key]], [item["id"] for item in project[key]])
            self.assertEqual(imported["schemaVersion"], 3)
            self.assertEqual(imported["visualization"]["activeCameraId"], "camera-default")
            self.assertEqual(imported["openings"][0]["hostWallId"], "wall-1")
            self.assertEqual(imported["walls"][0]["typeId"], "wall-type")
            self.assertEqual(imported["walls"][0]["propertySetIds"], ["pset-acoustic"])
            self.assertEqual(imported["walls"][0]["classificationReferenceIds"], ["uniclass-wall"])
            self.assertEqual(imported["classifications"], project["classifications"])
            self.assertEqual(imported["classificationReferences"], project["classificationReferences"])
            self.assertEqual(imported["bimTypes"][0]["layers"][0]["thickness"], 0.2)

    def test_round_trip_preserves_grids_proxies_components_and_scalar_properties(self):
        geometry = {"bodyId": "body", "revision": 1, "recipeHash": "hash", "recipe": {"kind": "extrusion", "profile": [[0, 0, 0], [2, 0, 0], [2, 0, 1], [0, 0, 1]], "holes": [], "height": 0.5}}
        solid = {"id": "solid-1", "name": "Bench", "profile": [[0, 1.5, 0], [2, 1.5, 0], [2, 1.5, 1], [0, 1.5, 1]], "holes": [], "height": 0.5, "material": "timber", "levelId": "ground", "geometry": geometry}
        definition = {"id": "chair", "name": "Chair", "solids": [{"id": "seat", "name": "Seat", "profile": [[-0.3, 0, -0.3], [0.3, 0, -0.3], [0.3, 0, 0.3], [-0.3, 0, 0.3]], "holes": [], "height": 0.45, "material": "timber", "geometry": geometry}]}
        definition["solids"].append({**definition["solids"][0], "id": "back", "name": "Back", "profile": [[-0.3, 0.45, 0.2], [0.3, 0.45, 0.2], [0.3, 0.45, 0.3], [-0.3, 0.45, 0.3]]})
        project = {
            "schemaVersion": 3, "id": "authored-depth", "name": "Authored depth", "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0}, "levels": [{"id": "ground", "name": "Ground", "elevation": 0}], "activeLevelId": "ground",
            "propertySets": [{"id": "scalar", "name": "FORMAI_Scalars", "properties": {"Text": "rated", "Count": 7, "Ratio": 0.625, "Enabled": True}}],
            "bimTypes": [], "classifications": [], "classificationReferences": [],
            "walls": [], "slabs": [], "roofs": [], "openings": [], "rooms": [], "stairs": [], "beams": [],
            "columns": [{"id": "column-1", "name": "Column", "position": [1, 2, 1], "width": 0.4, "depth": 0.4, "height": 3, "material": "concrete", "levelId": "ground"}],
            "grids": [{"id": "grid-a", "name": "A", "start": [-2, 0, 1], "end": [8, 0, 1], "levelId": "ground"}],
            "directSolids": [solid], "componentDefinitions": [definition],
            "componentInstances": [{"id": "chair-1", "name": "Chair 1", "definitionId": "chair", "position": [3, 0, 2], "rotation": 0.5, "scale": [1, 1, 1], "levelId": "ground"}],
        }
        project["directSolids"][0]["propertySetIds"] = ["scalar"]
        with tempfile.TemporaryDirectory() as directory:
            source, ifc, imported_path = (Path(directory) / name for name in ("project.json", "project.ifc", "imported.json"))
            source.write_text(json.dumps(project), encoding="utf-8")
            export_project(source, ifc)
            model = ifcopenshell.open(ifc)
            proxies = {proxy.Tag: proxy for proxy in model.by_type("IfcBuildingElementProxy")}
            self.assertEqual(set(proxies), {"solid-1", "chair-1"})
            self.assertEqual(proxies["solid-1"].GlobalId, stable_global_id("authored-depth", "solid-1", "directSolid"))
            columns = {column.Tag: column for column in model.by_type("IfcColumn")}
            for product, height_mm in ((proxies["solid-1"], 1500), (columns["column-1"], 2000)):
                self.assertAlmostEqual(ifcopenshell.util.placement.get_local_placement(product.ObjectPlacement)[2][3], height_mm)
            # The back of the chair starts where the seat ends.
            settings = ifcopenshell.geom.settings()
            shape = ifcopenshell.geom.create_shape(settings, proxies["chair-1"])
            heights = {round(value, 4) for value in shape.geometry.verts[2::3]}
            self.assertEqual(heights, {0.0, 0.45, 0.9})
            import_project(ifc, imported_path)
            imported = json.loads(imported_path.read_text(encoding="utf-8"))
            self.assertEqual(imported["grids"], project["grids"])
            self.assertEqual(imported["directSolids"], project["directSolids"])
            self.assertEqual(imported["componentDefinitions"], project["componentDefinitions"])
            self.assertEqual(imported["componentInstances"], project["componentInstances"])
            self.assertEqual(imported["propertySets"][0]["properties"], project["propertySets"][0]["properties"])

    def test_round_trip_preserves_extended_ifc4_semantics(self):
        project = {
            "schemaVersion": 3, "id": "semantic", "name": "Semantic", "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0},
            "levels": [{"id": "ground", "name": "Ground", "elevation": 0}], "activeLevelId": "ground",
            "propertySets": [], "bimTypes": [], "classifications": [], "classificationReferences": [],
            "walls": [], "slabs": [], "roofs": [], "openings": [], "rooms": [], "stairs": [], "grids": [], "columns": [], "beams": [],
            "spatialHierarchy": {"projectId": "semantic", "site": {"id": "site-1", "name": "Site"}, "building": {"id": "building-1", "name": "Building"}},
            "zones": [{"id": "zone-1", "name": "Thermal zone", "spaceIds": []}],
            "groups": [{"id": "group-1", "name": "Envelope", "productIds": []}],
            "propertyTemplates": [{"id": "tpl-1", "name": "Wall template", "applicableEntity": "IfcWall", "properties": [{"name": "FireRating", "valueType": "string"}]}],
            "quantityMappings": [{"id": "qto-1", "name": "Wall quantity mapping", "productKind": "wall", "quantities": [{"name": "NetVolume", "source": "volume"}]}],
            "distributionSystems": [{"id": "system-1", "name": "Supply", "ports": [{"id": "port-1", "name": "Outlet", "flowDirection": "SOURCE", "connectedPortIds": ["port-2"]}, {"id": "port-2", "name": "Inlet", "flowDirection": "SINK", "connectedPortIds": ["port-1"]}]}],
            "materialAssociations": [{"id": "mat-1", "productId": "none", "kind": "constituent", "materials": [{"name": "Steel"}]}],
            "baseQuantities": [{"id": "q-1", "productId": "none", "quantities": {"Length": 2.5}}],
            "documents": [{"id": "doc-1", "name": "Specification", "location": "docs/spec.pdf", "taskIds": ["task-2"]}],
            "ownerMetadata": {"organization": "Example", "application": "FORM AI", "version": "test"},
            "schedules": [{"id": "schedule-1", "name": "Construction", "tasks": [{"id": "task-1", "name": "Mobilize", "predecessorIds": []}, {"id": "task-2", "name": "Install", "predecessorIds": ["task-1"]}]}],
        }
        with tempfile.TemporaryDirectory() as directory:
            source, ifc, imported_path = (Path(directory) / name for name in ("project.json", "project.ifc", "imported.json"))
            source.write_text(json.dumps(project), encoding="utf-8")
            export_project(source, ifc)
            model = ifcopenshell.open(ifc)
            self.assertEqual(len(model.by_type("IfcZone")), 1)
            self.assertEqual(len(model.by_type("IfcDistributionSystem")), 1)
            self.assertEqual(len(model.by_type("IfcDistributionPort")), 2)
            self.assertEqual(len(model.by_type("IfcRelConnectsPorts")), 1)
            self.assertEqual(len(model.by_type("IfcDocumentReference")), 1)
            self.assertEqual(model.by_type("IfcDocumentReference")[0].Location, "docs/spec.pdf")
            self.assertEqual(len(model.by_type("IfcWorkSchedule")), 1)
            self.assertEqual(len(model.by_type("IfcTask")), 2)
            self.assertEqual(len(model.by_type("IfcRelSequence")), 1)
            import_project(ifc, imported_path)
            imported = json.loads(imported_path.read_text(encoding="utf-8"))
            for key in ("spatialHierarchy", "propertyTemplates", "quantityMappings", "zones", "groups", "distributionSystems", "materialAssociations", "baseQuantities", "documents", "ownerMetadata", "schedules"):
                self.assertEqual(imported[key], project[key])

    def test_rejects_deep_or_oversized_extended_semantics(self):
        project = {
            "schemaVersion": 3, "id": "semantic-limits", "name": "Limits", "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0}, "levels": [{"id": "ground", "name": "Ground", "elevation": 0}], "activeLevelId": "ground",
            "propertySets": [], "bimTypes": [], "classifications": [], "classificationReferences": [],
            "walls": [], "slabs": [], "roofs": [], "openings": [], "rooms": [], "stairs": [], "grids": [], "columns": [], "beams": [],
            "ownerMetadata": {"application": "x" * 2049},
        }
        with tempfile.TemporaryDirectory() as directory:
            source, output = (Path(directory) / name for name in ("project.json", "project.ifc"))
            source.write_text(json.dumps(project), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "semantic text exceeds"):
                export_project(source, output)
            nested = "leaf"
            for _ in range(14):
                nested = {"child": nested}
            project["ownerMetadata"] = nested
            source.write_text(json.dumps(project), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "maximum depth"):
                export_project(source, output)

    def test_rejects_unknown_and_excessive_classification_assignments(self):
        project = {
            "schemaVersion": 3, "id": "classification-limits", "name": "Limits", "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0},
            "levels": [{"id": "ground", "name": "Ground", "elevation": 0}], "activeLevelId": "ground",
            "propertySets": [], "bimTypes": [], "classifications": [], "classificationReferences": [],
            "walls": [{"id": "w", "name": "Wall", "start": [0, 0, 0], "end": [1, 0, 0], "height": 2, "thickness": .2, "material": "concrete", "levelId": "ground", "classificationReferenceIds": ["missing"]}],
            "slabs": [], "roofs": [], "openings": [], "rooms": [], "stairs": [], "grids": [], "columns": [], "beams": []
        }
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "project.json"
            output = Path(directory) / "project.ifc"
            source.write_text(json.dumps(project), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Unknown classification reference missing"):
                export_project(source, output)
            project["walls"][0]["classificationReferenceIds"] = [f"r-{index}" for index in range(33)]
            source.write_text(json.dumps(project), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "exceed the supported limit"):
                export_project(source, output)

    def test_rejects_oversized_properties_and_exchange_payloads(self):
        project = {
            "schemaVersion": 3, "id": "limits", "name": "Limits", "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0},
            "levels": [{"id": "ground", "name": "Ground", "elevation": 0}], "activeLevelId": "ground",
            "propertySets": [{"id": "oversized", "name": "Pset_Limits", "properties": {"Text": "x" * 16385}}],
            "bimTypes": [], "walls": [{"id": "w", "name": "Wall", "start": [0, 0, 0], "end": [1, 0, 0], "height": 2, "thickness": .2, "material": "concrete", "levelId": "ground"}],
            "slabs": [], "roofs": [], "openings": [], "rooms": [], "stairs": [], "grids": [], "columns": [], "beams": []
        }
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "project.json"
            output = Path(directory) / "project.ifc"
            source.write_text(json.dumps(project), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Unsupported or oversized property"):
                export_project(source, output)
            project["propertySets"] = []
            project["walls"][0]["adversarial"] = "x" * 65536
            source.write_text(json.dumps(project), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Exchange payload.*exceeds"):
                export_project(source, output)

    def test_rejects_unsupported_component_scale_and_reports_foreign_proxy(self):
        project = {
            "schemaVersion": 3, "id": "proxy-limits", "name": "Proxy limits", "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0}, "levels": [{"id": "ground", "name": "Ground", "elevation": 0}], "activeLevelId": "ground",
            "propertySets": [], "bimTypes": [], "classifications": [], "classificationReferences": [],
            "walls": [], "slabs": [], "roofs": [], "openings": [], "rooms": [], "stairs": [], "grids": [], "columns": [], "beams": [], "directSolids": [],
            "componentDefinitions": [{"id": "box", "name": "Box", "solids": [{"id": "body", "name": "Body", "profile": [[0, 0, 0], [1, 0, 0], [1, 0, 1]], "holes": [], "height": 1, "material": "timber", "geometry": {}}]}],
            "componentInstances": [{"id": "box-1", "name": "Box", "definitionId": "box", "position": [0, 0, 0], "rotation": 0, "scale": [2, 1, 1], "levelId": "ground"}],
        }
        with tempfile.TemporaryDirectory() as directory:
            source, ifc, imported_path = (Path(directory) / name for name in ("project.json", "project.ifc", "imported.json"))
            source.write_text(json.dumps(project), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "unsupported non-unit scale"):
                export_project(source, ifc)
            project["componentInstances"][0]["scale"] = [1, 1, 1]
            source.write_text(json.dumps(project), encoding="utf-8")
            export_project(source, ifc)
            model = ifcopenshell.open(ifc)
            proxy = model.by_type("IfcBuildingElementProxy")[0]
            for relation in list(proxy.IsDefinedBy):
                pset = relation.RelatingPropertyDefinition
                if pset.Name == "Pset_FORMAIExchange":
                    model.remove(relation)
                    model.remove(pset)
            model.write(ifc)
            import_project(ifc, imported_path)
            imported = json.loads(imported_path.read_text(encoding="utf-8"))
            self.assertEqual(imported["componentInstances"], [])
            self.assertEqual(imported["ifcImportDiagnostics"][0]["code"], "UNSUPPORTED_PROXY_GEOMETRY")
            self.assertEqual(imported["ifcImportDiagnostics"][0]["entityId"], "box-1")

    def test_imports_standard_ifc_without_private_exchange_data(self):
        project = {
            "schemaVersion": 3,
            "id": "foreign-source",
            "name": "Foreign model",
            "units": "metric",
            "level": {"id": "ground", "name": "Ground", "elevation": 0},
            "levels": [{"id": "ground", "name": "Ground", "elevation": 0}],
            "activeLevelId": "ground",
            "propertySets": [], "bimTypes": [],
            "walls": [{"id": "wall-1", "name": "Wall", "start": [0, 0, 0], "end": [5, 0, 0], "height": 3, "thickness": 0.2, "material": "concrete", "levelId": "ground"}],
            "slabs": [{"id": "slab-1", "name": "Floor", "start": [0, 0, 0], "end": [5, 0, 4], "thickness": 0.2, "material": "concrete", "levelId": "ground"}],
            "roofs": [], "openings": [], "rooms": [], "stairs": [], "grids": [],
            "columns": [], "beams": [], "updatedAt": "2026-01-01T00:00:00Z",
        }
        with tempfile.TemporaryDirectory() as directory:
            source_json = Path(directory) / "source.json"
            source_ifc = Path(directory) / "source.ifc"
            output = Path(directory) / "foreign.json"
            source_json.write_text(json.dumps(project), encoding="utf-8")
            export_project(source_json, source_ifc)
            model = ifcopenshell.open(source_ifc)
            model.by_type("IfcProject")[0].LongName = None
            for relation in list(model.by_type("IfcRelDefinesByProperties")):
                pset = relation.RelatingPropertyDefinition
                if pset and pset.Name == "Pset_FORMAIExchange":
                    model.remove(relation)
                    model.remove(pset)
            for product in (*model.by_type("IfcWall"), *model.by_type("IfcSlab")):
                product.Tag = None
            model.write(source_ifc)

            import_project(source_ifc, output)
            imported = json.loads(output.read_text(encoding="utf-8"))
            self.assertTrue(imported["id"].startswith("project-"))
            self.assertEqual(len(imported["walls"]), 1)
            self.assertEqual(len(imported["slabs"]), 1)
            self.assertAlmostEqual(imported["walls"][0]["height"], 3)
            self.assertAlmostEqual(imported["walls"][0]["thickness"], 0.2)
            self.assertAlmostEqual(imported["slabs"][0]["thickness"], 0.2)


if __name__ == "__main__":
    unittest.main()
