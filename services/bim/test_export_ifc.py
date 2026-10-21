import json
import tempfile
import unittest
from pathlib import Path

import ifcopenshell

from export_ifc import export_project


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
            "walls": [
                {"id": "w1", "name": "Wall 1", "start": [0, 0, 0], "end": [6, 0, 0], "height": 3, "thickness": 0.2, "material": "plaster", "levelId": "ground"},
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


if __name__ == "__main__":
    unittest.main()
