#pragma once

// Core FlatList uses React Native's default OnLoad.cpp, with zero third-party
// native modules or view managers to autolink.
namespace facebook::react {
inline std::shared_ptr<TurboModule> autolinking_ModuleProvider(
    const std::string&, const JavaTurboModule::InitParams&) { return nullptr; }
inline std::shared_ptr<TurboModule> autolinking_cxxModuleProvider(
    const std::string&, const std::shared_ptr<CallInvoker>&) { return nullptr; }
inline void autolinking_registerProviders(std::shared_ptr<const ComponentDescriptorProviderRegistry>) {}
} // namespace facebook::react
