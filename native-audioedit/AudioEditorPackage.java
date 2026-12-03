package com.musicplus.audioedit;

import com.facebook.react.ReactPackage;
import com.facebook.react.bridge.NativeModule;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.uimanager.ViewManager;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class AudioEditorPackage implements ReactPackage {
    @Override
    public List<NativeModule> createNativeModules(ReactApplicationContext context) {
        // the original single-song editor stays as it was; "MultiEditor" is the engine of the multi-strip screen
        List<NativeModule> modules = new ArrayList<NativeModule>();
        modules.add(new AudioEditorModule(context));
        modules.add(new MultiEditorModule(context));
        return modules;
    }

    @Override
    public List<ViewManager> createViewManagers(ReactApplicationContext context) {
        return Collections.emptyList();
    }
}
