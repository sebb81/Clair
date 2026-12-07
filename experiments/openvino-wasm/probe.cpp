#include <emscripten/bind.h>
#include <openvino/openvino.hpp>
#include <openvino/op/constant.hpp>
#include <openvino/op/gather.hpp>
#include <openvino/op/parameter.hpp>

#include <algorithm>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

std::string generate(const std::string& device) {
    // Each row gives next-token logits for the previous token.
    // This hand-authored graph exercises evaluation and autoregressive feedback.
    auto weights = ov::op::v0::Constant::create(ov::element::f32, {4, 4},
        std::vector<float>{0, 5, 0, 0, 0, 0, 5, 0, 0, 0, 0, 5, 5, 0, 0, 0});
    auto token = std::make_shared<ov::op::v0::Parameter>(ov::element::i64, ov::Shape{});
    auto axis = ov::op::v0::Constant::create(ov::element::i64, {}, std::vector<int64_t>{0});
    auto gather = std::make_shared<ov::op::v8::Gather>(weights, token, axis);
    auto model = std::make_shared<ov::Model>(ov::OutputVector{gather}, ov::ParameterVector{token});
    ov::Tensor input(ov::element::i64, {});
    ov::TensorVector output{ov::Tensor(ov::element::f32, {4})};
    ov::InferRequest request;
    if (!device.empty()) {
        request = ov::Core().compile_model(model, device).create_infer_request();
        request.set_input_tensor(input);
    }
    const std::string vocabulary[]{"", "Bonjour", " Clair", "."};
    int64_t next = 0;
    std::string text;
    for (int step = 0; step < 4; ++step) {
        *input.data<int64_t>() = next;
        if (!device.empty()) {
            request.infer();
            output.front() = request.get_output_tensor();
        } else if (!model->evaluate(output, {input})) {
            throw std::runtime_error("OpenVINO graph evaluation failed");
        }
        auto logits = output.front().data<const float>();
        next = std::max_element(logits, logits + 4) - logits;
        if (next == 0) break;
        text += vocabulary[next];
    }
    return text;
}

std::string available_devices() {
    std::string result;
    for (const auto& device : ov::Core().get_available_devices()) {
        if (!result.empty()) result += ", ";
        result += device;
    }
    return result;
}

std::string generate_on_device(const std::string& device) {
    try {
        return generate(device);
    } catch (const std::exception& error) {
        return std::string("Échec : ") + error.what();
    }
}
}

EMSCRIPTEN_BINDINGS(clair_openvino_probe) {
    emscripten::function("generate", &generate);
    emscripten::function("generateOnDevice", &generate_on_device);
    emscripten::function("availableDevices", &available_devices);
}
