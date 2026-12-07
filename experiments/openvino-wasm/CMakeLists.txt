add_executable(clair_openvino_probe probe.cpp)
target_link_libraries(clair_openvino_probe PRIVATE openvino::runtime)
target_compile_features(clair_openvino_probe PRIVATE cxx_std_17)
target_compile_options(clair_openvino_probe PRIVATE -fexceptions)
target_link_options(clair_openvino_probe PRIVATE --bind --no-entry -fexceptions -msimd128
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sALLOW_MEMORY_GROWTH=1
    -sSTACK_SIZE=4194304 -sSTACK_OVERFLOW_CHECK=2)
set_target_properties(clair_openvino_probe PROPERTIES SUFFIX ".mjs")
