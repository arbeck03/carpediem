package app.cdmm.client

import android.app.Application
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import app.cdmm.client.core.Cdmm
import app.cdmm.client.core.Device
import app.cdmm.client.core.Signals
import app.cdmm.client.core.Store
import app.cdmm.client.widget.Widgets

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        getString(R.string.cdmm_preview_server).takeIf { it.isNotBlank() }?.let { Store(this).server = it }
        Cdmm.device = Device.PHONE
        Cdmm.onUpdated = { context -> scope.launch { Widgets.redraw(context) } }
        Signals.ensureChannels(this)
        Cdmm.startSync(this)
    }

    companion object {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    }
}
