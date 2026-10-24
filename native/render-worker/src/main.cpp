#include <windows.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

#include <nlohmann/json.hpp>

namespace fs = std::filesystem;
using json = nlohmann::json;

namespace {
constexpr std::uintmax_t kMaxSceneBytes = 16u * 1024u * 1024u;
constexpr std::size_t kMaxPrimitives = 250000;
constexpr std::size_t kMaxVerticesPerMesh = 1000000;
constexpr std::size_t kMaxIndicesPerMesh = 3000000;
constexpr std::size_t kMaxSceneVertices = 2000000;
constexpr std::size_t kMaxSceneIndices = 6000000;
constexpr std::size_t kMaxDiagnostics = 64u * 1024u;
constexpr DWORD kRendererTimeoutMs = 170000;
constexpr DWORD kGpuAttemptTimeoutMs = 45000;

enum class BackendMode { Auto, Gpu, Cpu };

struct Vec2 { double x; double y; };
struct Vec3 { double x; double y; double z; };
struct TextureSet {
  std::string id;
  fs::path albedo;
  fs::path normal;
  fs::path roughness;
  double scaleMeters{};
};
struct Material {
  std::string id;
  Vec3 color;
  double roughness;
  double metallic;
  double transmission;
  TextureSet textures;
};
enum class PrimitiveKind { Box, Mesh };
struct Primitive {
  std::string id;
  PrimitiveKind kind;
  Vec3 size{};
  Vec3 position{};
  double rotationY{};
  std::vector<Vec3> vertices;
  std::vector<unsigned> indices;
  std::vector<Vec2> uvs;
  std::string material;
};
struct Scene {
  std::string quality;
  unsigned sampleLimit{};
  unsigned maxPathDepth{};
  bool denoise{true};
  unsigned progressiveIntervalMs{};
  std::vector<std::string> aovs;
  int width;
  int height;
  Vec3 cameraPosition;
  Vec3 cameraTarget;
  double fieldOfView;
  Vec3 sunDirection;
  double sunIntensity;
  double skyIntensity;
  fs::path environmentImage;
  double environmentRotation{};
  double environmentIntensity{};
  std::vector<Material> materials;
  std::vector<Primitive> primitives;
};

[[noreturn]] void fail(const std::string& message) { throw std::runtime_error(message); }

std::string readText(const fs::path& path) {
  const auto size = fs::file_size(path);
  if (size > kMaxSceneBytes) fail("scene exceeds the 16 MiB limit");
  std::ifstream input(path, std::ios::binary);
  if (!input) fail("unable to open scene: " + path.string());
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

void writeText(const fs::path& path, const std::string& value) {
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  if (!output) fail("unable to write " + path.string());
  output << value;
  if (!output) fail("unable to finish writing " + path.string());
}

double finiteNumber(const json& value, const char* name, double minimum, double maximum) {
  if (!value.is_number()) fail(std::string(name) + " must be numeric");
  const double number = value.get<double>();
  if (!std::isfinite(number) || number < minimum || number > maximum)
    fail(std::string(name) + " is outside the supported range");
  return number;
}

Vec2 vec2(const json& value, const char* name, double maximumMagnitude = 1000000.0) {
  if (!value.is_array() || value.size() != 2) fail(std::string(name) + " must contain two numbers");
  return {finiteNumber(value[0], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[1], name, -maximumMagnitude, maximumMagnitude)};
}

Vec3 vec3(const json& value, const char* name, double maximumMagnitude = 1000000.0) {
  if (!value.is_array() || value.size() != 3) fail(std::string(name) + " must contain three numbers");
  return {finiteNumber(value[0], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[1], name, -maximumMagnitude, maximumMagnitude),
          finiteNumber(value[2], name, -maximumMagnitude, maximumMagnitude)};
}

fs::path trustedAssetPath(const json& value, const char* name) {
  if (!value.is_string()) fail(std::string(name) + " must be a resolved path");
  const fs::path path = fs::path(value.get<std::string>());
  if (!path.is_absolute() || !fs::is_regular_file(path)) fail(std::string(name) + " is not a readable packaged asset");
  return path;
}

std::string identifier(const std::string& source, const std::string& prefix, std::size_t index) {
  std::string result = prefix;
  result.push_back('_');
  for (const unsigned char character : source) {
    if ((character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') ||
        (character >= '0' && character <= '9') || character == '_') result.push_back(static_cast<char>(character));
    else result.push_back('_');
    if (result.size() >= 96) break;
  }
  result.push_back('_');
  result += std::to_string(index);
  return result;
}

Scene parseScene(const json& root) {
  if (!root.is_object()) fail("render scene must be an object");
  const int schemaVersion = root.value("schemaVersion", 0);
  if (schemaVersion < 1 || schemaVersion > 4) fail("unsupported render scene schema");
  Scene scene{};
  scene.quality = root.value("quality", "");
  if (scene.quality != "preview" && scene.quality != "final") fail("quality must be preview or final");
  scene.sampleLimit = scene.quality == "preview" ? 16u : 96u;
  scene.maxPathDepth = scene.quality == "preview" ? 6u : 10u;
  scene.progressiveIntervalMs = scene.quality == "preview" ? 750u : 1500u;
  scene.aovs = {"beauty"};
  if (schemaVersion == 4) {
    const auto& preset = root.at("preset");
    if (preset.value("id", "") != scene.quality) fail("preset must match render quality");
    scene.sampleLimit = preset.value("sampleLimit", 0u);
    scene.maxPathDepth = preset.value("maxPathDepth", 0u);
    scene.denoise = preset.value("denoise", false);
    scene.progressiveIntervalMs = preset.value("progressiveIntervalMs", 0u);
    const unsigned expectedSamples = scene.quality == "preview" ? 16u : 96u;
    const unsigned expectedDepth = scene.quality == "preview" ? 6u : 10u;
    const unsigned expectedInterval = scene.quality == "preview" ? 750u : 1500u;
    if (scene.sampleLimit != expectedSamples || scene.maxPathDepth != expectedDepth || !scene.denoise ||
        scene.progressiveIntervalMs != expectedInterval)
      fail("unsupported renderer-neutral preset");
    scene.aovs.clear();
    const auto& aovs = root.at("aovs");
    if (!aovs.is_array() || aovs.empty() || aovs.size() > 4) fail("AOVs must be a bounded non-empty array");
    for (const auto& aov : aovs) {
      const std::string name = aov.get<std::string>();
      if (name != "beauty" && name != "albedo" && name != "normal" && name != "depth")
        fail("unsupported renderer-neutral AOV");
      if (std::find(scene.aovs.begin(), scene.aovs.end(), name) != scene.aovs.end()) fail("duplicate AOV");
      scene.aovs.push_back(name);
    }
    if (std::find(scene.aovs.begin(), scene.aovs.end(), "beauty") == scene.aovs.end())
      fail("AOVs must include beauty");
  }
  scene.width = root.value("width", 0);
  scene.height = root.value("height", 0);
  if (scene.width < 320 || scene.width > 8192 || scene.height < 240 || scene.height > 8192)
    fail("render dimensions are outside the supported range");

  const auto& camera = root.at("camera");
  scene.cameraPosition = vec3(camera.at("position"), "camera.position");
  scene.cameraTarget = vec3(camera.at("target"), "camera.target");
  scene.fieldOfView = finiteNumber(camera.at("fieldOfView"), "camera.fieldOfView", 5.0, 150.0);
  const double cameraDistance = std::hypot(std::hypot(scene.cameraPosition.x - scene.cameraTarget.x,
                                                       scene.cameraPosition.y - scene.cameraTarget.y),
                                           scene.cameraPosition.z - scene.cameraTarget.z);
  if (cameraDistance < 0.001) fail("camera position and target must differ");

  const auto& environment = root.at("environment");
  scene.sunDirection = vec3(environment.at("sunDirection"), "environment.sunDirection", 1000.0);
  const double sunLength = std::hypot(std::hypot(scene.sunDirection.x, scene.sunDirection.y), scene.sunDirection.z);
  if (sunLength < 0.001) fail("sun direction must be non-zero");
  scene.sunDirection = {scene.sunDirection.x / sunLength, scene.sunDirection.y / sunLength,
                        scene.sunDirection.z / sunLength};
  scene.sunIntensity = finiteNumber(environment.at("sunIntensity"), "environment.sunIntensity", 0.0, 1000.0);
  scene.skyIntensity = finiteNumber(environment.at("skyIntensity"), "environment.skyIntensity", 0.0, 1000.0);
  if (schemaVersion >= 3 && environment.contains("image")) {
    const auto& image = environment.at("image");
    scene.environmentImage = trustedAssetPath(image.at("resolvedPath"), "environment.image.resolvedPath");
    scene.environmentRotation = finiteNumber(image.at("rotation"), "environment.image.rotation", -6.283185307, 6.283185307);
    scene.environmentIntensity = finiteNumber(image.at("intensity"), "environment.image.intensity", 0.0, 100.0);
  }

  const auto& materials = root.at("materials");
  if (!materials.is_object() || materials.size() > 4096) fail("materials must be a bounded object");
  std::size_t materialIndex = 0;
  std::unordered_map<std::string, std::string> materialNames;
  for (const auto& [key, value] : materials.items()) {
    Material material{identifier(key, "mat", materialIndex++), vec3(value.at("baseColor"), "material.baseColor", 1.0),
                      finiteNumber(value.at("roughness"), "material.roughness", 0.0, 1.0),
                      finiteNumber(value.at("metallic"), "material.metallic", 0.0, 1.0),
                      finiteNumber(value.value("transmission", 0.0), "material.transmission", 0.0, 1.0), {}};
    if (schemaVersion >= 3 && value.contains("textures")) {
      const auto& textures = value.at("textures");
      material.textures.id = identifier(textures.at("id").get<std::string>(), "tex", materialIndex);
      material.textures.scaleMeters = finiteNumber(textures.at("scaleMeters"), "material.textures.scaleMeters", 0.05, 100.0);
      material.textures.albedo = trustedAssetPath(textures.at("albedoPath"), "material.textures.albedoPath");
      material.textures.normal = trustedAssetPath(textures.at("normalPath"), "material.textures.normalPath");
      material.textures.roughness = trustedAssetPath(textures.at("roughnessPath"), "material.textures.roughnessPath");
    }
    materialNames.emplace(key, material.id);
    scene.materials.push_back(material);
  }
  if (scene.materials.empty()) {
    scene.materials.push_back({"mat_default_0", {0.7, 0.7, 0.7}, 0.8, 0.0, 0.0, {}});
    materialNames.emplace("", scene.materials.front().id);
  }

  const auto& primitives = root.at("primitives");
  if (!primitives.is_array() || primitives.size() > kMaxPrimitives) fail("primitives must be a bounded array");
  std::size_t primitiveIndex = 0;
  std::size_t sceneVertexCount = 0;
  std::size_t sceneIndexCount = 0;
  for (const auto& value : primitives) {
    Primitive primitive{};
    primitive.id = identifier(value.value("id", "object"), "obj", primitiveIndex++);
    const std::string kind = value.value("kind", "");
    if (kind == "box") {
      primitive.kind = PrimitiveKind::Box;
      primitive.size = vec3(value.at("size"), "primitive.size");
      primitive.position = vec3(value.at("position"), "primitive.position");
      primitive.rotationY = finiteNumber(value.at("rotationY"), "primitive.rotationY", -100000.0, 100000.0);
      if (primitive.size.x <= 0.0 || primitive.size.y <= 0.0 || primitive.size.z <= 0.0)
        fail("primitive size must be positive");
    } else if (kind == "mesh" && schemaVersion >= 2) {
      primitive.kind = PrimitiveKind::Mesh;
      const auto& vertices = value.at("vertices");
      const auto& indices = value.at("indices");
      if (!vertices.is_array() || vertices.size() < 3 || vertices.size() > kMaxVerticesPerMesh)
        fail("mesh vertices must be a bounded array with at least three entries");
      if (!indices.is_array() || indices.empty() || indices.size() % 3 != 0 || indices.size() > kMaxIndicesPerMesh)
        fail("mesh indices must be a bounded non-empty triangle array");
      if (sceneVertexCount > kMaxSceneVertices - vertices.size() ||
          sceneIndexCount > kMaxSceneIndices - indices.size())
        fail("aggregate mesh data exceeds the supported limit");
      primitive.vertices.reserve(vertices.size());
      for (const auto& vertex : vertices) primitive.vertices.push_back(vec3(vertex, "mesh.vertex"));
      primitive.indices.reserve(indices.size());
      for (const auto& index : indices) {
        if (!index.is_number_integer()) fail("mesh indices must be non-negative integers");
        const auto parsed = index.get<std::int64_t>();
        if (parsed < 0 || static_cast<std::uint64_t>(parsed) >= primitive.vertices.size() ||
            static_cast<std::uint64_t>(parsed) > std::numeric_limits<unsigned>::max())
          fail("mesh index is outside the vertex array");
        primitive.indices.push_back(static_cast<unsigned>(parsed));
      }
      if (schemaVersion >= 3) {
        const auto& uvs = value.at("uvs");
        if (!uvs.is_array() || uvs.size() != vertices.size()) fail("schema v3 mesh UV count must match vertices");
        primitive.uvs.reserve(uvs.size());
        for (const auto& uv : uvs) primitive.uvs.push_back(vec2(uv, "mesh.uv"));
      }
      sceneVertexCount += vertices.size();
      sceneIndexCount += indices.size();
    } else {
      fail(schemaVersion == 1 ? "schema v1 only supports box primitives" : "unsupported primitive kind");
    }
    const std::string sourceMaterial = value.value("material", "");
    const auto found = materialNames.find(sourceMaterial);
    primitive.material = found == materialNames.end() ? scene.materials.front().id : found->second;
    scene.primitives.push_back(std::move(primitive));
  }
  return scene;
}

std::string numbers(const std::vector<double>& values) {
  std::ostringstream output;
  output << std::setprecision(10);
  for (std::size_t index = 0; index < values.size(); ++index) {
    if (index) output << ' ';
    output << values[index];
  }
  return output.str();
}

std::array<Vec3, 8> boxCorners(const Primitive& box) {
  const double cosine = std::cos(box.rotationY), sine = std::sin(box.rotationY);
  std::array<Vec3, 8> vertices{};
  std::size_t index = 0;
  for (const double y : {-0.5, 0.5}) for (const double z : {-0.5, 0.5}) for (const double x : {-0.5, 0.5}) {
    const double localX = x * box.size.x, localY = y * box.size.y, localZ = z * box.size.z;
    vertices[index++] = {box.position.x + cosine * localX + sine * localZ, box.position.y + localY,
                         box.position.z - sine * localX + cosine * localZ};
  }
  return vertices;
}

struct BoxMesh {
  std::vector<Vec3> vertices;
  std::vector<unsigned> indices;
  std::vector<Vec2> uvs;
};

BoxMesh boxMesh(const Primitive& box) {
  const auto corners = boxCorners(box);
  static constexpr std::array<std::array<unsigned, 4>, 6> faces = {{
      {{0, 1, 3, 2}}, {{4, 6, 7, 5}}, {{0, 4, 5, 1}},
      {{2, 3, 7, 6}}, {{0, 2, 6, 4}}, {{1, 5, 7, 3}}
  }};
  const std::array<Vec2, 6> dimensions = {{{box.size.x, box.size.z}, {box.size.x, box.size.z},
      {box.size.x, box.size.y}, {box.size.x, box.size.y}, {box.size.z, box.size.y}, {box.size.z, box.size.y}}};
  BoxMesh mesh;
  mesh.vertices.reserve(24);
  mesh.indices.reserve(36);
  mesh.uvs.reserve(24);
  for (std::size_t face = 0; face < faces.size(); ++face) {
    const unsigned base = static_cast<unsigned>(mesh.vertices.size());
    for (const unsigned corner : faces[face]) mesh.vertices.push_back(corners[corner]);
    mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
    mesh.uvs.insert(mesh.uvs.end(), {{0.0, 0.0}, {dimensions[face].x, 0.0},
                                    {dimensions[face].x, dimensions[face].y}, {0.0, dimensions[face].y}});
  }
  return mesh;
}

std::string escapedSdlPath(const fs::path& path);

void imageTexture(std::ostringstream& output, const std::string& id, const fs::path& file,
                  double gamma, double scaleMeters) {
  output << "scene.textures." << id << ".type = imagemap\n"
         << "scene.textures." << id << ".file = \"" << escapedSdlPath(file) << "\"\n"
         << "scene.textures." << id << ".gamma = " << gamma << "\n"
         << "scene.textures." << id << ".wrap = repeat\n"
         << "scene.textures." << id << ".mapping.type = uvmapping2d\n"
         << "scene.textures." << id << ".mapping.uvscale = " << 1.0 / scaleMeters << ' ' << 1.0 / scaleMeters << "\n";
}

std::string makeScene(const Scene& scene) {
  std::ostringstream output;
  output << std::setprecision(10);
  output << "scene.camera.type = perspective\n"
         << "scene.camera.lookat.orig = " << scene.cameraPosition.x << ' ' << scene.cameraPosition.y << ' ' << scene.cameraPosition.z << "\n"
         << "scene.camera.lookat.target = " << scene.cameraTarget.x << ' ' << scene.cameraTarget.y << ' ' << scene.cameraTarget.z << "\n"
         << "scene.camera.up = 0 1 0\nscene.camera.fieldofview = " << scene.fieldOfView << "\n"
         << "scene.camera.cliphither = 0.01\nscene.camera.clipyon = 100000\n";
  for (const auto& material : scene.materials) {
    if (material.transmission >= 0.5) {
      output << "scene.materials." << material.id << ".type = archglass\n"
             << "scene.materials." << material.id << ".kr = 1 1 1\n"
             << "scene.materials." << material.id << ".kt = " << material.color.x << ' ' << material.color.y << ' ' << material.color.z << "\n"
             << "scene.materials." << material.id << ".interiorior = 1.52\n";
      continue;
    }
    const bool textured = !material.textures.id.empty();
    if (textured) {
      const std::string albedo = material.textures.id + "_albedo";
      const std::string normal = material.textures.id + "_normal";
      const std::string normalMap = material.textures.id + "_normalmap";
      const std::string roughness = material.textures.id + "_roughness";
      imageTexture(output, albedo, material.textures.albedo, 2.2, material.textures.scaleMeters);
      imageTexture(output, normal, material.textures.normal, 1.0, material.textures.scaleMeters);
      imageTexture(output, roughness, material.textures.roughness, 1.0, material.textures.scaleMeters);
      output << "scene.textures." << normalMap << ".type = normalmap\n"
             << "scene.textures." << normalMap << ".texture = " << normal << "\n"
             << "scene.materials." << material.id << ".type = disney\n"
             << "scene.materials." << material.id << ".basecolor = " << albedo << "\n"
             << "scene.materials." << material.id << ".roughness = " << roughness << "\n"
             << "scene.materials." << material.id << ".normaltex = " << normalMap << "\n";
    } else {
      output << "scene.materials." << material.id << ".type = disney\n"
             << "scene.materials." << material.id << ".basecolor = " << material.color.x << ' ' << material.color.y << ' ' << material.color.z << "\n"
             << "scene.materials." << material.id << ".roughness = " << material.roughness << "\n";
    }
    output << "scene.materials." << material.id << ".metallic = " << material.metallic << "\n"
           << "scene.materials." << material.id << ".speculartransmission = " << material.transmission << "\n";
  }
  for (const auto& primitive : scene.primitives) {
    std::vector<Vec3> vertices;
    std::vector<unsigned> indices;
    std::vector<Vec2> uvs;
    if (primitive.kind == PrimitiveKind::Box) {
      BoxMesh box = boxMesh(primitive);
      vertices = std::move(box.vertices);
      indices = std::move(box.indices);
      uvs = std::move(box.uvs);
    } else {
      vertices = primitive.vertices;
      indices = primitive.indices;
      uvs = primitive.uvs;
    }
    std::vector<double> flat;
    flat.reserve(vertices.size() * 3);
    for (const auto& vertex : vertices) flat.insert(flat.end(), {vertex.x, vertex.y, vertex.z});
    output << "scene.objects." << primitive.id << ".material = " << primitive.material << "\n"
           << "scene.objects." << primitive.id << ".shape = " << primitive.id << "_shape\n"
           << "scene.shapes." << primitive.id << "_shape.type = inlinedmesh\n"
           << "scene.shapes." << primitive.id << "_shape.vertices = " << numbers(flat) << "\n"
           << "scene.shapes." << primitive.id << "_shape.faces = ";
    for (std::size_t index = 0; index < indices.size(); ++index) output << (index ? " " : "") << indices[index];
    output << "\n";
    if (!uvs.empty()) {
      std::vector<double> flatUvs;
      flatUvs.reserve(uvs.size() * 2);
      for (const auto& uv : uvs) flatUvs.insert(flatUvs.end(), {uv.x, uv.y});
      output << "scene.shapes." << primitive.id << "_shape.uvs = " << numbers(flatUvs) << "\n";
    }
  }
  // LuxCore's sun direction points from the scene toward the sun; the contract stores incoming light direction.
  output << "scene.lights.formai_sun.type = sun\nscene.lights.formai_sun.dir = "
         << -scene.sunDirection.x << ' ' << -scene.sunDirection.y << ' ' << -scene.sunDirection.z << "\n"
         << "scene.lights.formai_sun.gain = " << scene.sunIntensity << ' ' << scene.sunIntensity << ' ' << scene.sunIntensity << "\n";
  if (!scene.environmentImage.empty()) {
    const double cosine = std::cos(scene.environmentRotation), sine = std::sin(scene.environmentRotation);
    output << "scene.lights.formai_environment.type = infinite\n"
           << "scene.lights.formai_environment.file = \"" << escapedSdlPath(scene.environmentImage) << "\"\n"
           << "scene.lights.formai_environment.gamma = 1\n"
           << "scene.lights.formai_environment.gain = " << scene.environmentIntensity << ' ' << scene.environmentIntensity << ' ' << scene.environmentIntensity << "\n"
           << "scene.lights.formai_environment.transformation = "
           << cosine << " 0 " << -sine << " 0 0 1 0 0 " << sine << " 0 " << cosine << " 0 0 0 0 1\n";
  } else {
    output << "scene.lights.formai_sky.type = sky2\nscene.lights.formai_sky.dir = "
           << -scene.sunDirection.x << ' ' << -scene.sunDirection.y << ' ' << -scene.sunDirection.z << "\n"
           << "scene.lights.formai_sky.gain = " << scene.skyIntensity << ' ' << scene.skyIntensity << ' ' << scene.skyIntensity << "\n"
           << "scene.lights.formai_sky.turbidity = 2.4\nscene.lights.formai_sky.ground.enable = 1\n"
           << "scene.lights.formai_sky.ground.autoscale = 1\n";
  }
  return output.str();
}

std::string escapedSdlPath(const fs::path& path) {
  std::string value = path.generic_string();
  if (value.find_first_of("\r\n\"") != std::string::npos) fail("output path contains unsupported characters");
  return value;
}

std::string makeConfig(const Scene& scene, const fs::path& scenePath, const fs::path& rendererOutput, bool gpu) {
  const bool preview = scene.quality == "preview";
  std::ostringstream output;
  output << "renderengine.type = " << (gpu ? "PATHOCL" : "PATHCPU") << "\n"
         << "renderengine.seed = 1\nsampler.type = SOBOL\n";
  if (gpu) output << "opencl.cpu.use = 0\nopencl.gpu.use = 1\nopencl.native.threads.count = 0\n";
  output << "batch.haltspp = " << scene.sampleLimit << "\n"
         << "batch.periodicsave = " << std::max(1u, scene.progressiveIntervalMs / 1000u) << "\n"
         << "path.pathdepth.total = " << scene.maxPathDepth << "\npath.pathdepth.diffuse = 4\n"
         << "path.pathdepth.glossy = 4\npath.pathdepth.specular = 6\npath.clamping.variance.maxvalue = 10\n"
         << "film.width = " << scene.width << "\nfilm.height = " << scene.height << "\n"
         << "film.filter.type = BLACKMANHARRIS\nfilm.filter.width = 1.5\n";
  if (scene.denoise)
    output << "film.imagepipelines.0.0.type = INTEL_OIDN\n"
           << "film.imagepipelines.0.0.quality = " << (preview ? "FAST" : "HIGH") << "\n";
  output << "film.imagepipelines.0.1.type = TONEMAP_REINHARD02\n"
         << "film.imagepipelines.0.1.prescale = 1\nfilm.imagepipelines.0.1.postscale = 1.2\nfilm.imagepipelines.0.1.burn = 3.75\n"
         << "film.imagepipelines.0.2.type = GAMMA_CORRECTION\nfilm.imagepipelines.0.2.value = 2.2\n";
  std::size_t outputIndex = 0;
  for (const auto& aov : scene.aovs) {
    const char* type = aov == "beauty" ? "RGB_IMAGEPIPELINE" :
                       aov == "albedo" ? "ALBEDO" : aov == "normal" ? "AVG_SHADING_NORMAL" : "DEPTH";
    const fs::path path = aov == "beauty" ? rendererOutput :
                          rendererOutput.parent_path() / ("aov-" + aov + ".exr");
    output << "film.outputs." << outputIndex << ".type = " << type << "\n";
    if (aov == "beauty") output << "film.outputs." << outputIndex << ".index = 0\n";
    output << "film.outputs." << outputIndex << ".filename = \"" << escapedSdlPath(path) << "\"\n";
    ++outputIndex;
  }
  output << "scene.file = \"" << escapedSdlPath(scenePath) << "\"\n";
  return output.str();
}

void emitProgress(const std::string& stage, double progress, const std::string& message,
                  const fs::path& imagePath = {}, unsigned sampleCount = 0) {
  json event = {{"type", "progress"}, {"stage", stage}, {"progress", progress},
                {"message", message}, {"imagePath", nullptr}, {"sampleCount", nullptr}};
  if (!imagePath.empty()) event["imagePath"] = imagePath.string();
  if (sampleCount > 0) event["sampleCount"] = sampleCount;
  std::cout << event.dump() << '\n' << std::flush;
}

bool isPng(const fs::path& path) {
  static constexpr std::array<unsigned char, 8> signature = {137,80,78,71,13,10,26,10};
  std::ifstream input(path, std::ios::binary);
  std::array<unsigned char, 8> actual{};
  return input.read(reinterpret_cast<char*>(actual.data()), static_cast<std::streamsize>(actual.size())) && actual == signature;
}

std::wstring quoteArgument(const std::wstring& value) {
  if (value.find_first_of(L" \t\"") == std::wstring::npos) return value;
  std::wstring result = L"\"";
  std::size_t slashes = 0;
  for (const wchar_t character : value) {
    if (character == L'\\') { ++slashes; continue; }
    if (character == L'\"') { result.append(slashes * 2 + 1, L'\\'); result.push_back(character); slashes = 0; continue; }
    result.append(slashes, L'\\'); slashes = 0; result.push_back(character);
  }
  result.append(slashes * 2, L'\\');
  result.push_back(L'\"');
  return result;
}

std::string readDiagnostics(const fs::path& path) {
  std::ifstream input(path, std::ios::binary);
  std::string value(kMaxDiagnostics, '\0');
  input.read(value.data(), static_cast<std::streamsize>(value.size()));
  value.resize(static_cast<std::size_t>(input.gcount()));
  return value;
}

int runRenderer(const fs::path& executable, const fs::path& config, const fs::path& workingDirectory,
                const fs::path& diagnostics, DWORD timeoutMs, const fs::path& progressiveSource,
                const fs::path& progressiveSnapshot, unsigned progressiveIntervalMs,
                unsigned sampleCount) {
  SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
  HANDLE log = CreateFileW(diagnostics.c_str(), GENERIC_WRITE, FILE_SHARE_READ, &security, CREATE_ALWAYS,
                           FILE_ATTRIBUTE_NORMAL, nullptr);
  if (log == INVALID_HANDLE_VALUE) fail("unable to create renderer diagnostics");
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  if (!job) { CloseHandle(log); fail("unable to create renderer job object"); }
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
    CloseHandle(job); CloseHandle(log); fail("unable to configure renderer job object");
  }
  std::wstring command = quoteArgument(executable.wstring()) + L" -o " + quoteArgument(config.wstring());
  std::vector<wchar_t> mutableCommand(command.begin(), command.end());
  mutableCommand.push_back(L'\0');
  STARTUPINFOW startup{};
  startup.cb = sizeof(startup);
  startup.dwFlags = STARTF_USESTDHANDLES;
  startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
  startup.hStdOutput = log;
  startup.hStdError = log;
  PROCESS_INFORMATION process{};
  const BOOL created = CreateProcessW(executable.c_str(), mutableCommand.data(), nullptr, nullptr, TRUE,
                                      CREATE_NO_WINDOW | CREATE_SUSPENDED, nullptr, workingDirectory.c_str(),
                                      &startup, &process);
  CloseHandle(log);
  if (!created) { CloseHandle(job); fail("unable to start luxcoreconsole.exe (error " + std::to_string(GetLastError()) + ")"); }
  if (!AssignProcessToJobObject(job, process.hProcess)) {
    TerminateProcess(process.hProcess, 1); CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
    fail("unable to contain LuxCore process");
  }
  ResumeThread(process.hThread);
  const ULONGLONG started = GetTickCount64();
  bool snapshotPublished = false;
  DWORD wait = WAIT_TIMEOUT;
  while (wait == WAIT_TIMEOUT) {
    const ULONGLONG elapsed = GetTickCount64() - started;
    if (elapsed >= timeoutMs) break;
    const DWORD remaining = static_cast<DWORD>(timeoutMs - elapsed);
    const DWORD interval = std::max<DWORD>(100, progressiveIntervalMs);
    wait = WaitForSingleObject(process.hProcess, std::min(remaining, interval));
    if (!snapshotPublished && isPng(progressiveSource)) {
      fs::create_directories(progressiveSnapshot.parent_path());
      if (CopyFileW(progressiveSource.c_str(), progressiveSnapshot.c_str(), FALSE)) {
        emitProgress("preview", 0.75, "Intermediate image available", progressiveSnapshot, sampleCount);
        snapshotPublished = true;
      }
    }
  }
  if (wait != WAIT_OBJECT_0) {
    TerminateJobObject(job, 1); WaitForSingleObject(process.hProcess, 5000);
    CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
    fail(wait == WAIT_TIMEOUT ? "LuxCore renderer timed out" : "unable to wait for LuxCore renderer");
  }
  DWORD exitCode = 1;
  GetExitCodeProcess(process.hProcess, &exitCode);
  CloseHandle(process.hThread); CloseHandle(process.hProcess); CloseHandle(job);
  return static_cast<int>(exitCode);
}

fs::path executableDirectory() {
  std::wstring value(32768, L'\0');
  const DWORD length = GetModuleFileNameW(nullptr, value.data(), static_cast<DWORD>(value.size()));
  if (length == 0 || length >= value.size()) fail("unable to resolve worker executable path");
  value.resize(length);
  return fs::path(value).parent_path();
}

void atomicReplace(const fs::path& source, const fs::path& destination) {
  fs::create_directories(destination.parent_path());
  if (!MoveFileExW(source.c_str(), destination.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH))
    fail("unable to move rendered PNG to requested output");
}

int selfTest() {
  const json valid = {
    {"schemaVersion", 1}, {"quality", "preview"}, {"width", 320}, {"height", 240},
    {"camera", {{"position", {4,3,4}}, {"target", {0,1,0}}, {"fieldOfView", 48}}},
    {"environment", {{"sunDirection", {-0.4,-0.8,-0.3}}, {"sunIntensity", 3}, {"skyIntensity", 0.75}}},
    {"materials", {{"warm plaster", {{"baseColor", {0.7,0.6,0.5}}, {"roughness", 0.8}, {"metallic", 0}}}}},
    {"primitives", {{{"id", "wall one"}, {"kind", "box"}, {"size", {4,3,0.2}}, {"position", {0,1.5,0}}, {"rotationY", 0.5}, {"material", "warm plaster"}}}}
  };
  const Scene preview = parseScene(valid);
  const std::string scene = makeScene(preview);
  const std::string cpuConfig = makeConfig(preview, "scene.scn", "result.png", false);
  const std::string gpuConfig = makeConfig(preview, "scene.scn", "result.png", true);
  if (scene.find("inlinedmesh") == std::string::npos || scene.find("disney") == std::string::npos ||
      scene.find("scene.lights.formai_sun") == std::string::npos || cpuConfig.find("batch.haltspp = 16") == std::string::npos ||
      cpuConfig.find("renderengine.type = PATHCPU") == std::string::npos || gpuConfig.find("renderengine.type = PATHOCL") == std::string::npos ||
      gpuConfig.find("opencl.cpu.use = 0") == std::string::npos || cpuConfig.find("INTEL_OIDN") == std::string::npos ||
      cpuConfig.find("quality = FAST") == std::string::npos)
    fail("preview translation self-test failed");
  json finalJson = valid;
  finalJson["quality"] = "final";
  const std::string finalConfig = makeConfig(parseScene(finalJson), "scene.scn", "result.png", false);
  if (finalConfig.find("batch.haltspp = 96") == std::string::npos || finalConfig.find("quality = HIGH") == std::string::npos)
    fail("final preset self-test failed");
  json meshJson = valid;
  meshJson["schemaVersion"] = 2;
  meshJson["materials"]["glass"] = {{"baseColor", {0.5,0.7,0.8}}, {"roughness", 0.1}, {"metallic", 0}, {"transmission", 0.9}};
  meshJson["primitives"].push_back({{"id", "roof mesh"}, {"kind", "mesh"},
    {"vertices", {{0,0,0}, {1,0,0}, {0,1,0}}}, {"indices", {0,1,2}}, {"material", "glass"}});
  const std::string meshScene = makeScene(parseScene(meshJson));
  if (meshScene.find("type = archglass") == std::string::npos ||
      meshScene.find("obj_roof_mesh_1_shape.faces = 0 1 2") == std::string::npos)
    fail("schema v2 mesh translation self-test failed");

  const fs::path testAssets = fs::temp_directory_path() / ("formai-worker-assets-" + std::to_string(GetCurrentProcessId()));
  fs::create_directories(testAssets);
  const fs::path albedo = testAssets / "albedo.jpg";
  const fs::path normal = testAssets / "normal.jpg";
  const fs::path roughness = testAssets / "roughness.jpg";
  const fs::path environment = testAssets / "environment.hdr";
  writeText(albedo, "test"); writeText(normal, "test"); writeText(roughness, "test"); writeText(environment, "test");
  json v3 = meshJson;
  v3["schemaVersion"] = 3;
  v3["materials"]["warm plaster"]["textures"] = {
    {"id", "plaster"}, {"scaleMeters", 2.0}, {"albedoPath", albedo.string()},
    {"normalPath", normal.string()}, {"roughnessPath", roughness.string()}
  };
  v3["environment"]["image"] = {
    {"id", "farm-field-puresky"}, {"resolvedPath", environment.string()}, {"rotation", 0.5}, {"intensity", 0.8}
  };
  v3["primitives"][1]["uvs"] = {{0,0}, {1,0}, {0,1}};
  const std::string v3Scene = makeScene(parseScene(v3));
  if (v3Scene.find("type = imagemap") == std::string::npos || v3Scene.find("gamma = 2.2") == std::string::npos ||
      v3Scene.find("type = normalmap") == std::string::npos || v3Scene.find("normaltex = tex_plaster_") == std::string::npos ||
      v3Scene.find("_shape.uvs = 0 0 1 0 0 1") == std::string::npos ||
      v3Scene.find("formai_environment.type = infinite") == std::string::npos ||
      v3Scene.find("formai_sky.type = sky2") != std::string::npos)
    fail("schema v3 PBR translation self-test failed");
  json v4 = v3;
  v4["schemaVersion"] = 4;
  v4["preset"] = {{"id", "preview"}, {"sampleLimit", 16}, {"maxPathDepth", 6},
                    {"denoise", true}, {"progressiveIntervalMs", 750}};
  v4["aovs"] = {"beauty", "albedo", "normal", "depth"};
  const Scene parsedV4 = parseScene(v4);
  const std::string v4Config = makeConfig(parsedV4, "scene.scn", "render.png", false);
  fs::remove_all(testAssets);
  if (v4Config.find("film.outputs.1.type = ALBEDO") == std::string::npos ||
      v4Config.find("film.outputs.2.type = AVG_SHADING_NORMAL") == std::string::npos ||
      v4Config.find("film.outputs.3.type = DEPTH") == std::string::npos ||
      v4Config.find("aov-depth.exr") == std::string::npos)
    fail("schema v4 preset and AOV translation self-test failed");
  json invalid = valid;
  invalid["primitives"][0]["size"][0] = 0;
  try { (void)parseScene(invalid); fail("invalid primitive was accepted"); } catch (const std::runtime_error&) {}
  json invalidMesh = meshJson;
  invalidMesh["primitives"][1]["indices"] = {0, 1, 3};
  try { (void)parseScene(invalidMesh); fail("invalid mesh was accepted"); } catch (const std::runtime_error&) {}
  std::cout << "Render worker self-tests passed.\n";
  return 0;
}

int render(const fs::path& scenePath, const fs::path& outputPath, fs::path renderer, BackendMode mode) {
  const Scene scene = parseScene(json::parse(readText(scenePath)));
  fs::create_directories(outputPath.parent_path());
  const fs::path jobDirectory = outputPath.parent_path() / "luxcore-job";
  fs::create_directories(jobDirectory);
  const fs::path luxScene = jobDirectory / "scene.scn";
  const fs::path config = jobDirectory / "render.cfg";
  const fs::path rendererOutput = jobDirectory / "render.png";
  const fs::path progressiveSnapshot = outputPath.parent_path() / "progress.png";
  emitProgress("preparing", 0.05, "Preparing renderer-neutral scene");
  writeText(luxScene, makeScene(scene));
  if (renderer.empty()) renderer = executableDirectory() / "luxcoreconsole.exe";
  if (!fs::is_regular_file(renderer)) fail("luxcoreconsole.exe is missing beside the render worker");
  renderer = fs::absolute(renderer);
  const auto started = GetTickCount64();
  std::string gpuFailure;
  if (mode != BackendMode::Cpu) {
    const fs::path diagnostics = jobDirectory / "luxcore-gpu.log";
    writeText(config, makeConfig(scene, luxScene, rendererOutput, true));
    emitProgress("rendering", 0.15, "Rendering with GPU backend");
    try {
      const DWORD timeout = mode == BackendMode::Gpu ? kRendererTimeoutMs : kGpuAttemptTimeoutMs;
      const int exitCode = runRenderer(renderer, fs::absolute(config), fs::absolute(jobDirectory), diagnostics, timeout,
                                       rendererOutput, progressiveSnapshot, scene.progressiveIntervalMs,
                                       scene.sampleLimit);
      if (exitCode == 0 && isPng(rendererOutput)) {
        atomicReplace(rendererOutput, outputPath);
        emitProgress("complete", 1.0, "Render complete with GPU backend", outputPath, scene.sampleLimit);
        return 0;
      }
      gpuFailure = "LuxCore GPU backend exited with code " + std::to_string(exitCode) + ": " + readDiagnostics(diagnostics);
    } catch (const std::exception& error) {
      gpuFailure = error.what();
    }
    if (mode == BackendMode::Gpu) fail(gpuFailure);
    std::error_code ignored;
    fs::remove(rendererOutput, ignored);
    emitProgress("fallback", 0.3, "GPU unavailable; falling back to CPU");
  }
  const ULONGLONG elapsed = GetTickCount64() - started;
  if (elapsed >= kRendererTimeoutMs) fail("LuxCore render deadline exhausted before CPU fallback");
  const fs::path diagnostics = jobDirectory / "luxcore-cpu.log";
  emitProgress("rendering", mode == BackendMode::Cpu ? 0.15 : 0.4, "Rendering with CPU backend");
  writeText(config, makeConfig(scene, luxScene, rendererOutput, false));
  const int exitCode = runRenderer(renderer, fs::absolute(config), fs::absolute(jobDirectory), diagnostics,
                                   static_cast<DWORD>(kRendererTimeoutMs - elapsed), rendererOutput,
                                   progressiveSnapshot, scene.progressiveIntervalMs, scene.sampleLimit);
  if (exitCode != 0) fail("LuxCore CPU backend exited with code " + std::to_string(exitCode) + ": " + readDiagnostics(diagnostics));
  if (!isPng(rendererOutput)) fail("LuxCore CPU backend did not produce a valid PNG image: " + readDiagnostics(diagnostics));
  atomicReplace(rendererOutput, outputPath);
  emitProgress("complete", 1.0,
               gpuFailure.empty() ? "Render complete with CPU backend" : "Render complete after GPU fallback",
               outputPath, scene.sampleLimit);
  return 0;
}
} // namespace

int wmain(int argc, wchar_t* argv[]) {
  try {
    if (argc == 2 && std::wstring(argv[1]) == L"--self-test") return selfTest();
    fs::path scene, output, renderer;
    BackendMode mode = BackendMode::Auto;
    for (int index = 1; index < argc; ++index) {
      const std::wstring argument = argv[index];
      if ((argument == L"--scene" || argument == L"--output" || argument == L"--luxcore-console" || argument == L"--backend") && index + 1 >= argc)
        fail("missing value for command-line argument");
      if (argument == L"--scene") scene = argv[++index];
      else if (argument == L"--output") output = argv[++index];
      else if (argument == L"--luxcore-console") renderer = argv[++index];
      else if (argument == L"--backend") {
        const std::wstring value = argv[++index];
        if (value == L"auto") mode = BackendMode::Auto;
        else if (value == L"gpu") mode = BackendMode::Gpu;
        else if (value == L"cpu") mode = BackendMode::Cpu;
        else fail("backend must be auto, gpu, or cpu");
      } else fail("unknown command-line argument");
    }
    if (scene.empty() || output.empty()) fail("usage: formai-render-worker --scene <scene.json> --output <render.png> [--backend auto|gpu|cpu]");
    return render(fs::absolute(scene), fs::absolute(output), renderer, mode);
  } catch (const json::exception& error) {
    std::cerr << "Invalid scene JSON: " << error.what() << '\n';
  } catch (const std::exception& error) {
    std::cerr << "Render worker error: " << error.what() << '\n';
  }
  return 1;
}
