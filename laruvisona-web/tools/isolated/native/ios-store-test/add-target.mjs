#!/usr/bin/env node
/*
  検証用の作業コピーの Xcode のプロジェクトに、アプリ内課金の試験（LaruStoreTest）を足す。2026-12-22
    node add-target.mjs <mobile/ios/App の場所>
  足すのは検証用の作業コピーだけ（終わったら git で元に戻す）。ストアに出すアプリのプロジェクトには入れない
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(process.argv[2] ?? '');
const PBX = path.join(APP, 'App.xcodeproj', 'project.pbxproj');
let s = fs.readFileSync(PBX, 'utf8');
if (s.includes('LaruStoreTest')) { console.log('もう足してあります'); process.exit(0); }
const NAME = 'LaruStoreTest'; const HOST = '504EC3031FED79650016851F'; const PROJECT = '504EC2FC1FED79650016851F';
const id = (n) => `1A57E57000000000000000${String(n).padStart(2, '0')}`;
const put = (before, text) => { if (s.split(before).length !== 2) throw new Error(`差し込む所が 1 つではない：${before.slice(0, 60)}`); s = s.replace(before, () => text + before); };
const after = (mark, text) => { if (s.split(mark).length !== 2) throw new Error(`差し込む所が 1 つではない：${mark.slice(0, 60)}`); s = s.replace(mark, () => mark + text); };

put('/* End PBXBuildFile section */', `\t\t${id(1)} /* ${NAME}.swift in Sources */ = {isa = PBXBuildFile; fileRef = ${id(3)} /* ${NAME}.swift */; };\n\t\t${id(2)} /* Laru.storekit in Resources */ = {isa = PBXBuildFile; fileRef = ${id(4)} /* Laru.storekit */; };\n`);
put('/* Begin PBXFileReference section */', `/* Begin PBXContainerItemProxy section */\n\t\t${id(12)} /* PBXContainerItemProxy */ = {\n\t\t\tisa = PBXContainerItemProxy;\n\t\t\tcontainerPortal = ${PROJECT} /* Project object */;\n\t\t\tproxyType = 1;\n\t\t\tremoteGlobalIDString = ${HOST};\n\t\t\tremoteInfo = App;\n\t\t};\n/* End PBXContainerItemProxy section */\n\n`);
put('/* End PBXFileReference section */', `\t\t${id(3)} /* ${NAME}.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ${NAME}.swift; sourceTree = "<group>"; };\n\t\t${id(4)} /* Laru.storekit */ = {isa = PBXFileReference; lastKnownFileType = text; path = Laru.storekit; sourceTree = "<group>"; };\n\t\t${id(5)} /* ${NAME}.xctest */ = {isa = PBXFileReference; explicitFileType = wrapper.cfbundle; includeInIndex = 0; path = ${NAME}.xctest; sourceTree = BUILT_PRODUCTS_DIR; };\n`);
put('/* End PBXFrameworksBuildPhase section */', `\t\t${id(6)} /* Frameworks */ = {\n\t\t\tisa = PBXFrameworksBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n\t\t\t);\n\t\t\trunOnlyForDeploymentPostprocessing = 0;\n\t\t};\n`);
after('\t\t\t\t504EC3061FED79650016851F /* App */,\n', `\t\t\t\t${id(7)} /* ${NAME} */,\n`);
after('\t\t\t\t504EC3041FED79650016851F /* App.app */,\n', `\t\t\t\t${id(5)} /* ${NAME}.xctest */,\n`);
put('/* End PBXGroup section */', `\t\t${id(7)} /* ${NAME} */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\t${id(3)} /* ${NAME}.swift */,\n\t\t\t\t${id(4)} /* Laru.storekit */,\n\t\t\t);\n\t\t\tpath = ${NAME};\n\t\t\tsourceTree = "<group>";\n\t\t};\n`);
put('/* End PBXNativeTarget section */', `\t\t${id(8)} /* ${NAME} */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tbuildConfigurationList = ${id(16)} /* Build configuration list for PBXNativeTarget "${NAME}" */;\n\t\t\tbuildPhases = (\n\t\t\t\t${id(10)} /* Sources */,\n\t\t\t\t${id(6)} /* Frameworks */,\n\t\t\t\t${id(9)} /* Resources */,\n\t\t\t);\n\t\t\tbuildRules = (\n\t\t\t);\n\t\t\tdependencies = (\n\t\t\t\t${id(11)} /* PBXTargetDependency */,\n\t\t\t);\n\t\t\tname = ${NAME};\n\t\t\tproductName = ${NAME};\n\t\t\tproductReference = ${id(5)} /* ${NAME}.xctest */;\n\t\t\tproductType = "com.apple.product-type.bundle.unit-test";\n\t\t};\n`);
after('\t\t\t\t504EC3031FED79650016851F /* App */,\n', `\t\t\t\t${id(8)} /* ${NAME} */,\n`);
after('\t\t\t\t\t\tProvisioningStyle = Automatic;\n\t\t\t\t\t};\n', `\t\t\t\t\t${id(8)} = {\n\t\t\t\t\t\tCreatedOnToolsVersion = 16.0;\n\t\t\t\t\t\tTestTargetID = ${HOST};\n\t\t\t\t\t};\n`);
put('/* End PBXResourcesBuildPhase section */', `\t\t${id(9)} /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n\t\t\t\t${id(2)} /* Laru.storekit in Resources */,\n\t\t\t);\n\t\t\trunOnlyForDeploymentPostprocessing = 0;\n\t\t};\n`);
put('/* End PBXSourcesBuildPhase section */', `\t\t${id(10)} /* Sources */ = {\n\t\t\tisa = PBXSourcesBuildPhase;\n\t\t\tbuildActionMask = 2147483647;\n\t\t\tfiles = (\n\t\t\t\t${id(1)} /* ${NAME}.swift in Sources */,\n\t\t\t);\n\t\t\trunOnlyForDeploymentPostprocessing = 0;\n\t\t};\n`);
after('/* End PBXSourcesBuildPhase section */\n', `\n/* Begin PBXTargetDependency section */\n\t\t${id(11)} /* PBXTargetDependency */ = {\n\t\t\tisa = PBXTargetDependency;\n\t\t\ttarget = ${HOST} /* App */;\n\t\t\ttargetProxy = ${id(12)} /* PBXContainerItemProxy */;\n\t\t};\n/* End PBXTargetDependency section */\n`);
const conf = (n, name) => `\t\t${id(n)} /* ${name} */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n\t\t\t\tBUNDLE_LOADER = "$(TEST_HOST)";\n\t\t\t\tCODE_SIGN_STYLE = Automatic;\n\t\t\t\tCURRENT_PROJECT_VERSION = 1;\n\t\t\t\tGENERATE_INFOPLIST_FILE = YES;\n\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 17.0;\n\t\t\t\tMARKETING_VERSION = 1.0;\n\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = jp.laruvisona.laru.storetest;\n\t\t\t\tPRODUCT_NAME = "$(TARGET_NAME)";\n\t\t\t\tSWIFT_EMIT_LOC_STRINGS = NO;\n\t\t\t\tSWIFT_VERSION = 5.0;\n\t\t\t\tTARGETED_DEVICE_FAMILY = 1;\n\t\t\t\tTEST_HOST = "$(BUILT_PRODUCTS_DIR)/App.app/$(BUNDLE_EXECUTABLE_FOLDER_PATH)/App";\n\t\t\t};\n\t\t\tname = ${name};\n\t\t};\n`;
put('/* End XCBuildConfiguration section */', conf(14, 'Debug') + conf(15, 'Release'));
put('/* End XCConfigurationList section */', `\t\t${id(16)} /* Build configuration list for PBXNativeTarget "${NAME}" */ = {\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = (\n\t\t\t\t${id(14)} /* Debug */,\n\t\t\t\t${id(15)} /* Release */,\n\t\t\t);\n\t\t\tdefaultConfigurationIsVisible = 0;\n\t\t\tdefaultConfigurationName = Release;\n\t\t};\n`);
fs.writeFileSync(PBX, s);

const dir = path.join(APP, NAME); fs.mkdirSync(dir, { recursive: true });
for (const f of [`${NAME}.swift`, 'Laru.storekit']) fs.copyFileSync(path.join(HERE, f), path.join(dir, f));
const ref = (bp, file, name) => `<BuildableReference BuildableIdentifier = "primary" BlueprintIdentifier = "${bp}" BuildableName = "${file}" BlueprintName = "${name}" ReferencedContainer = "container:App.xcodeproj"></BuildableReference>`;
const app = ref(HOST, 'App.app', 'App');
const schemes = path.join(APP, 'App.xcodeproj', 'xcshareddata', 'xcschemes'); fs.mkdirSync(schemes, { recursive: true });
fs.writeFileSync(path.join(schemes, `${NAME}.xcscheme`), `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "1600" version = "1.7">
   <BuildAction parallelizeBuildables = "YES" buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry buildForTesting = "YES" buildForRunning = "YES" buildForProfiling = "NO" buildForArchiving = "NO" buildForAnalyzing = "NO">${app}</BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv = "YES">
      <MacroExpansion>${app}</MacroExpansion>
      <Testables><TestableReference skipped = "NO">${ref(id(8), `${NAME}.xctest`, NAME)}</TestableReference></Testables>
   </TestAction>
   <LaunchAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle = "0" useCustomWorkingDirectory = "NO" ignoresPersistentStateOnLaunch = "NO" debugDocumentVersioning = "YES" debugServiceExtension = "internal" allowLocationSimulation = "YES">
      <BuildableProductRunnable runnableDebuggingMode = "0">${app}</BuildableProductRunnable>
   </LaunchAction>
</Scheme>
`);
console.log(`足しました：${NAME}（${PBX}）`);
