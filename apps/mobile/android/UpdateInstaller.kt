package ai.truenorth.mobile

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.annotation.Keep
import androidx.core.content.FileProvider
import java.io.File

/** Only hand a newer, matching application to the system package installer. */
@Keep
object UpdateInstaller {
    @JvmStatic
    fun access(context: Context, operation: String, path: String, version: String): String {
        require(operation == "install")
        val manager = context.packageManager
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        val installed = manager.getPackageInfo(context.packageName, flags)
        val apk = requireNotNull(manager.getPackageArchiveInfo(path, flags))
        require(apk.packageName == context.packageName && apk.versionName == version)
        require(apk.longVersionCode > installed.longVersionCode)
        val signer = requireNotNull(installed.signingInfo).apkContentsSigners.single()
        require(requireNotNull(apk.signingInfo).signingCertificateHistory.contains(signer))
        if (!manager.canRequestPackageInstalls()) {
            context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + context.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return "permission"
        }
        val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", File(path))
        context.startActivity(Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
        return "started"
    }
}
