#include <BRepAlgoAPI_Cut.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRep_Tool.hxx>
#include <GProp_GProps.hxx>
#include <Poly_Triangulation.hxx>
#include <Standard_Failure.hxx>
#include <TopAbs_Orientation.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Face.hxx>
#include <gp_Pnt.hxx>
#include <gp_Trsf.hxx>
#include <gp_Vec.hxx>

#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <limits>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
constexpr std::size_t kMaxRequestBytes = 64 * 1024;
constexpr double kMinDimension = 1e-7;

struct Box {
  std::array<double, 3> origin{};
  std::array<double, 3> size{};
};

struct Request {
  Box base;
  Box cutter;
  double linearDeflection = 0.004;
  double angularDeflection = 0.35;
};

struct Mesh {
  std::vector<double> positions;
  std::vector<double> normals;
  std::vector<std::uint32_t> indices;
  std::array<double, 6> bounds{
      std::numeric_limits<double>::max(), std::numeric_limits<double>::max(),
      std::numeric_limits<double>::max(), std::numeric_limits<double>::lowest(),
      std::numeric_limits<double>::lowest(), std::numeric_limits<double>::lowest()};
  int faceCount = 0;
  double volume = 0.0;
  double booleanMs = 0.0;
  double tessellationMs = 0.0;
};

std::string escapeJson(const std::string& value) {
  std::ostringstream out;
  for (const char character : value) {
    switch (character) {
      case '\\': out << "\\\\"; break;
      case '"': out << "\\\""; break;
      case '\n': out << "\\n"; break;
      case '\r': out << "\\r"; break;
      case '\t': out << "\\t"; break;
      default:
        if (static_cast<unsigned char>(character) >= 0x20) out << character;
    }
  }
  return out.str();
}

[[noreturn]] void fail(const std::string& code, const std::string& message) {
  throw std::runtime_error(code + ":" + message);
}

double parseNumber(const std::string& source, const std::string& key) {
  const std::regex pattern("\\\"" + key +
                           "\\\"\\s*:\\s*(-?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?)");
  std::smatch match;
  if (!std::regex_search(source, match, pattern)) fail("invalid_request", "missing " + key);
  const double value = std::stod(match[1].str());
  if (!std::isfinite(value)) fail("invalid_request", key + " must be finite");
  return value;
}

std::array<double, 3> parseVector(const std::string& source, const std::string& key) {
  const std::string number = "(-?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?)";
  const std::regex pattern("\\\"" + key + "\\\"\\s*:\\s*\\[\\s*" + number +
                           "\\s*,\\s*" + number + "\\s*,\\s*" + number + "\\s*\\]");
  std::smatch match;
  if (!std::regex_search(source, match, pattern)) fail("invalid_request", "invalid " + key);
  std::array<double, 3> value{std::stod(match[1].str()), std::stod(match[2].str()),
                              std::stod(match[3].str())};
  for (const double component : value) {
    if (!std::isfinite(component)) fail("invalid_request", key + " must be finite");
  }
  return value;
}

std::string objectFor(const std::string& source, const std::string& key) {
  const std::regex pattern("\\\"" + key + "\\\"\\s*:\\s*\\{([^{}]*)\\}");
  std::smatch match;
  if (!std::regex_search(source, match, pattern)) fail("invalid_request", "missing " + key);
  return match[1].str();
}

Request parseRequest(const std::string& source) {
  if (source.empty() || source.size() > kMaxRequestBytes)
    fail("invalid_request", "request size is invalid");
  if (parseNumber(source, "protocolVersion") != 1.0)
    fail("unsupported_protocol", "protocolVersion must be 1");
  if (!std::regex_search(source, std::regex("\\\"operation\\\"\\s*:\\s*\\\"boxCut\\\"")))
    fail("unsupported_operation", "operation must be boxCut");

  Request request;
  const std::string base = objectFor(source, "base");
  const std::string cutter = objectFor(source, "cutter");
  request.base.origin = parseVector(base, "origin");
  request.base.size = parseVector(base, "size");
  request.cutter.origin = parseVector(cutter, "origin");
  request.cutter.size = parseVector(cutter, "size");
  request.linearDeflection = parseNumber(source, "linearDeflection");
  request.angularDeflection = parseNumber(source, "angularDeflection");

  const auto validateBox = [](const Box& box, const char* name) {
    for (const double dimension : box.size) {
      if (dimension <= kMinDimension)
        fail("invalid_dimensions", std::string(name) + " dimensions must be positive");
    }
  };
  validateBox(request.base, "base");
  validateBox(request.cutter, "cutter");
  if (request.linearDeflection <= 0.0 || request.angularDeflection <= 0.0)
    fail("invalid_tessellation", "deflections must be positive");
  return request;
}

TopoDS_Shape makeBox(const Box& box) {
  return BRepPrimAPI_MakeBox(gp_Pnt(box.origin[0], box.origin[1], box.origin[2]),
                             box.size[0], box.size[1], box.size[2])
      .Shape();
}

void appendVertex(Mesh& mesh, const gp_Pnt& point, const gp_Vec& normal) {
  mesh.positions.insert(mesh.positions.end(), {point.X(), point.Y(), point.Z()});
  mesh.normals.insert(mesh.normals.end(), {normal.X(), normal.Y(), normal.Z()});
  mesh.bounds[0] = std::min(mesh.bounds[0], point.X());
  mesh.bounds[1] = std::min(mesh.bounds[1], point.Y());
  mesh.bounds[2] = std::min(mesh.bounds[2], point.Z());
  mesh.bounds[3] = std::max(mesh.bounds[3], point.X());
  mesh.bounds[4] = std::max(mesh.bounds[4], point.Y());
  mesh.bounds[5] = std::max(mesh.bounds[5], point.Z());
  mesh.indices.push_back(static_cast<std::uint32_t>(mesh.indices.size()));
}

Mesh run(const Request& request) {
  Mesh mesh;
  const auto booleanStart = std::chrono::steady_clock::now();
  BRepAlgoAPI_Cut cut;
  NCollection_List<TopoDS_Shape> arguments;
  NCollection_List<TopoDS_Shape> tools;
  arguments.Append(makeBox(request.base));
  tools.Append(makeBox(request.cutter));
  cut.SetArguments(arguments);
  cut.SetTools(tools);
  cut.SetNonDestructive(true);
  cut.Build();
  if (cut.HasErrors()) fail("boolean_failed", "OCCT subtraction failed");
  const TopoDS_Shape result = cut.Shape();
  if (result.IsNull()) fail("empty_result", "subtraction produced no shape");
  if (!BRepCheck_Analyzer(result, true).IsValid())
    fail("invalid_result", "OCCT produced an invalid B-rep");
  mesh.booleanMs = std::chrono::duration<double, std::milli>(
                       std::chrono::steady_clock::now() - booleanStart)
                       .count();

  GProp_GProps properties;
  BRepGProp::VolumeProperties(result, properties);
  mesh.volume = properties.Mass();
  if (!(mesh.volume > 0.0)) fail("empty_result", "subtraction removed the complete base");

  const auto tessellationStart = std::chrono::steady_clock::now();
  BRepMesh_IncrementalMesh mesher(result, request.linearDeflection, false,
                                  request.angularDeflection, true);
  if (mesher.GetStatusFlags() != 0) fail("tessellation_failed", "OCCT meshing failed");

  for (TopExp_Explorer explorer(result, TopAbs_FACE); explorer.More(); explorer.Next()) {
    const TopoDS_Face face = TopoDS::Face(explorer.Current());
    TopLoc_Location location;
    const occ::handle<Poly_Triangulation>& triangulation =
        BRep_Tool::Triangulation(face, location);
    if (triangulation.IsNull()) continue;
    ++mesh.faceCount;
    const gp_Trsf transform = location.Transformation();
    for (int triangleIndex = 1; triangleIndex <= triangulation->NbTriangles(); ++triangleIndex) {
      int first = 0, second = 0, third = 0;
      triangulation->Triangle(triangleIndex).Get(first, second, third);
      if (face.Orientation() == TopAbs_REVERSED) std::swap(second, third);
      gp_Pnt p1 = triangulation->Node(first).Transformed(transform);
      gp_Pnt p2 = triangulation->Node(second).Transformed(transform);
      gp_Pnt p3 = triangulation->Node(third).Transformed(transform);
      gp_Vec normal(gp_Vec(p1, p2).Crossed(gp_Vec(p1, p3)));
      if (normal.SquareMagnitude() <= 1e-24) continue;
      normal.Normalize();
      appendVertex(mesh, p1, normal);
      appendVertex(mesh, p2, normal);
      appendVertex(mesh, p3, normal);
    }
  }
  mesh.tessellationMs = std::chrono::duration<double, std::milli>(
                             std::chrono::steady_clock::now() - tessellationStart)
                             .count();
  if (mesh.indices.empty()) fail("tessellation_failed", "result has no triangles");
  return mesh;
}

template <typename T>
void writeArray(std::ostream& output, const std::vector<T>& values) {
  output << '[';
  for (std::size_t index = 0; index < values.size(); ++index) {
    if (index) output << ',';
    output << values[index];
  }
  output << ']';
}

void writeSuccess(const Mesh& mesh) {
  std::cout << std::setprecision(15)
            << "{\"ok\":true,\"protocolVersion\":1,\"kernelVersion\":\"OCCT 8.0.1\","
            << "\"timingsMs\":{\"boolean\":" << mesh.booleanMs
            << ",\"tessellation\":" << mesh.tessellationMs << "},\"positions\":";
  writeArray(std::cout, mesh.positions);
  std::cout << ",\"normals\":";
  writeArray(std::cout, mesh.normals);
  std::cout << ",\"indices\":";
  writeArray(std::cout, mesh.indices);
  std::cout << ",\"bounds\":[";
  for (std::size_t index = 0; index < mesh.bounds.size(); ++index) {
    if (index) std::cout << ',';
    std::cout << mesh.bounds[index];
  }
  std::cout << "],\"stats\":{\"faces\":" << mesh.faceCount
            << ",\"triangles\":" << mesh.indices.size() / 3
            << ",\"volume\":" << mesh.volume << "}}\n";
}

void validateMesh(const Mesh& mesh, const double expectedVolume) {
  if (mesh.indices.empty() || mesh.positions.size() != mesh.normals.size() ||
      mesh.positions.size() % 3 != 0 || mesh.indices.size() % 3 != 0 ||
      std::abs(mesh.volume - expectedVolume) > 1e-7)
    throw std::runtime_error("self_test_failed:unexpected mesh shape or volume");
  for (const double value : mesh.positions) {
    if (!std::isfinite(value)) throw std::runtime_error("self_test_failed:non-finite position");
  }
  for (const double value : mesh.normals) {
    if (!std::isfinite(value)) throw std::runtime_error("self_test_failed:non-finite normal");
  }
  const std::size_t vertexCount = mesh.positions.size() / 3;
  for (const std::uint32_t index : mesh.indices) {
    if (index >= vertexCount) throw std::runtime_error("self_test_failed:index out of bounds");
  }
}

template <typename Action>
void expectFailure(const std::string& expectedCode, const Action& action) {
  try {
    action();
  } catch (const std::runtime_error& error) {
    if (std::string(error.what()).rfind(expectedCode + ":", 0) == 0) return;
    throw;
  }
  throw std::runtime_error("self_test_failed:expected " + expectedCode);
}

int selfTest() {
  const Request cutRequest{{{0, 0, 0}, {4, 3, 2}}, {{1, 1, -0.5}, {2, 1, 3}}, 0.004, 0.35};
  const Mesh cutMesh = run(cutRequest);
  validateMesh(cutMesh, 20.0);
  const Mesh repeatedMesh = run(cutRequest);
  if (cutMesh.positions != repeatedMesh.positions || cutMesh.normals != repeatedMesh.normals ||
      cutMesh.indices != repeatedMesh.indices)
    throw std::runtime_error("self_test_failed:mesh output is not deterministic");

  const Request disjointRequest{{{0, 0, 0}, {4, 3, 2}}, {{10, 10, 10}, {1, 1, 1}}, 0.004, 0.35};
  validateMesh(run(disjointRequest), 24.0);
  const Request fullCutRequest{{{0, 0, 0}, {4, 3, 2}}, {{-1, -1, -1}, {6, 5, 4}}, 0.004, 0.35};
  expectFailure("empty_result", [&] { (void)run(fullCutRequest); });
  expectFailure("invalid_dimensions", [] {
    (void)parseRequest("{\"protocolVersion\":1,\"operation\":\"boxCut\","
                       "\"base\":{\"origin\":[0,0,0],\"size\":[4,0,2]},"
                       "\"cutter\":{\"origin\":[1,1,1],\"size\":[1,1,1]},"
                       "\"linearDeflection\":0.004,\"angularDeflection\":0.35}");
  });
  expectFailure("invalid_request", [] {
    (void)parseRequest("{\"protocolVersion\":1,\"operation\":\"boxCut\","
                       "\"base\":{\"origin\":[0,0,NaN],\"size\":[4,3,2]},"
                       "\"cutter\":{\"origin\":[1,1,1],\"size\":[1,1,1]},"
                       "\"linearDeflection\":0.004,\"angularDeflection\":0.35}");
  });
  std::cout << "geometry-occt self-test passed: subtraction, disjoint, full-cut, validation, "
            << cutMesh.indices.size() / 3 << " triangles\n";
  return 0;
}
}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc == 2 && std::string(argv[1]) == "--self-test") return selfTest();
    std::string request;
    if (!std::getline(std::cin, request)) fail("invalid_request", "stdin is empty");
    writeSuccess(run(parseRequest(request)));
    return 0;
  } catch (const Standard_Failure& error) {
    std::cout << "{\"ok\":false,\"error\":{\"code\":\"occt_failure\",\"message\":\""
              << escapeJson(error.what()) << "\"}}\n";
  } catch (const std::exception& error) {
    const std::string value = error.what();
    const std::size_t separator = value.find(':');
    const std::string code = separator == std::string::npos ? "internal_error" : value.substr(0, separator);
    const std::string message = separator == std::string::npos ? value : value.substr(separator + 1);
    std::cout << "{\"ok\":false,\"error\":{\"code\":\"" << escapeJson(code)
              << "\",\"message\":\"" << escapeJson(message) << "\"}}\n";
  }
  return 1;
}
