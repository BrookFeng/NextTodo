package cn.juniexd.nexttodo.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import cn.juniexd.nexttodo.Language
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.Server
import cn.juniexd.nexttodo.ui.NextTodoTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** Where a “插件卡片” widget gets its card (docs/android/widgets.md#插件卡片): as it is put on the home screen, set up
 * again from Android 12 on, or tapped with none. A card at the bottom over the home screen, as the app's sheet; tapping
 * outside or back leaves it, a widget being put there going with it. Signed out, it goes there at once, saying to sign in. */
class CardWidgetConfigure : ComponentActivity() {
    override fun attachBaseContext(base: Context) = super.attachBaseContext(Language.speaking(base))

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        val placed = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
        if (Server.token(this) == null) {
            // Drawn by none else: a widget with a configure activity gets no first update.
            lifecycleScope.launch {
                redraw(applicationContext, Kind.CARD)
                setResult(RESULT_OK, placed)
                finish()
            }
            return
        }
        val groups = Cards.groups(this)
        val chosen = Cards.chosen(this, id)
        setContent {
            val scope = rememberCoroutineScope()
            NextTodoTheme {
                CardPicker(groups, chosen, close = ::finish) {
                    scope.launch {
                        Cards.choose(applicationContext, id, it.plugin, it.name)
                        setResult(RESULT_OK, placed)
                        finish()
                        // Past this activity: as its plugin draws it, which only the page can say how.
                        CoroutineScope(Dispatchers.Main).launch { CardCalls.handOver(applicationContext) }
                    }
                }
            }
        }
        // After the content: a floating window takes its size from the theme until then.
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT)
        window.setGravity(Gravity.BOTTOM)
    }
}

/** As the app's sheet to pick a card (`WidgetSettings`): `groups` under their plugins' names, `chosen` ticked; `pick`
 * takes one, `close` none. */
@Composable
private fun CardPicker(groups: List<Pair<String, List<PluginCard>>>, chosen: Pair<String, String>?, close: () -> Unit, pick: (PluginCard) -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Surface(
        Modifier.fillMaxWidth().padding(12.dp),
        shape = RoundedCornerShape(28.dp),
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
        shadowElevation = 6.dp,
    ) {
        Column(Modifier.padding(top = 8.dp, bottom = 12.dp)) {
            Row(Modifier.padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.choose_card), Modifier.weight(1f), fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                IconButton(close) { Icon(painterResource(R.drawable.ic_close), stringResource(R.string.close)) }
            }
            if (groups.isEmpty()) {
                Text(stringResource(R.string.no_cards), Modifier.padding(horizontal = 20.dp, vertical = 12.dp), fontSize = 14.sp, color = muted)
                return@Column
            }
            LazyColumn(Modifier.heightIn(max = LocalConfiguration.current.screenHeightDp.dp * 0.6f)) {
                for ((plugin, cards) in groups) {
                    item { Text(plugin, Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 4.dp), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = muted) }
                    items(cards, key = { it.plugin to it.name }) { c ->
                        val here = chosen == c.plugin to c.name
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 8.dp).clip(RoundedCornerShape(12.dp)).clickable { pick(c) }.semantics { selected = here }.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(c.title, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                listOfNotNull(c.value, c.text.lineSequence().first().ifEmpty { null }).joinToString(" · ").ifEmpty { null }?.let {
                                    Text(it, fontSize = 13.sp, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            if (here) Icon(painterResource(R.drawable.ic_check), null, Modifier.padding(start = 8.dp).size(20.dp), tint = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
            }
        }
    }
}
