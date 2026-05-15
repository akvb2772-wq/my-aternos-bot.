const { Telegraf, Markup } = require('telegraf');
const fs = require('fs');
const mineflayer = require('mineflayer');
const bedrock = require('bedrock-protocol');

const BOT_TOKEN = '7415233806:AAFgfir20-hTP8vZRJ4e-PhFwEPKbehBsAE';
const DATA_FILE = 'servers.json';

let userServers = {};
let activeBots = {}; // { chatId: { client, type, moveInterval } }

if (fs.existsSync(DATA_FILE)) {
    userServers = JSON.parse(fs.readFileSync(DATA_FILE));
}

function saveData() {
    let toSave = {};
    for (let id in userServers) {
        toSave[id] = { host: userServers[id].host, port: userServers[id].port, version: userServers[id].version };
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(toSave, null, 2));
}

// دوال الحركة لمنع الطرد
function startMovingBot(client, type, chatId) {
    if (type === 'java') {
        // للجافا: يتحرك بشكل عشوائي
        const moveInterval = setInterval(() => {
            if (client && client.entity) {
                const yaw = Math.random() * Math.PI * 2;
                const pitch = (Math.random() - 0.5) * Math.PI / 2;
                client.look(yaw, pitch, false);
                
                // يسبح إذا كان في الماء
                if (client.entity.isInWater) {
                    client.setControlState('jump', true);
                    setTimeout(() => client.setControlState('jump', false), 500);
                } else {
                    // يمشي عشوائياً
                    const random = Math.random();
                    client.setControlState('forward', random > 0.7);
                    client.setControlState('back', random > 0.8 && random < 0.9);
                    setTimeout(() => {
                        client.setControlState('forward', false);
                        client.setControlState('back', false);
                    }, 2000);
                }
            }
        }, 30000); // كل 30 ثانية
        
        return moveInterval;
    } else {
        // للبيدروك: يتحرك بالماء أو يمشي
        const moveInterval = setInterval(() => {
            if (client) {
                // إرسال حزمة حركة للحفاظ على الاتصال
                client.queue('move_player', {
                    position: client.position,
                    pitch: client.pitch,
                    yaw: client.yaw,
                    head_yaw: client.yaw,
                    mode: 0
                });
            }
        }, 25000);
        
        return moveInterval;
    }
}

async function startBot(chatId, host, port, version = 'auto') {
    if (activeBots[chatId]) {
        await bot.telegram.sendMessage(chatId, '⚠️ يوجد بوت نشط بالفعل. أوقفه أولاً.');
        return false;
    }
    
    await bot.telegram.sendMessage(chatId, `⏳ جاري محاولة دخول البوت إلى ${host}:${port} ...`);
    
    // محاولة الاتصال كـ Java أولاً
    let javaSuccess = false;
    let bedrockSuccess = false;
    let client = null;
    let usedType = null;
    
    // تجربة جافا
    try {
        client = mineflayer.createBot({
            host: host,
            port: port,
            username: `AternosBot_${Math.floor(Math.random() * 9999)}`,
            version: false // auto detect
        });
        
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Java connection timeout')), 10000);
            client.once('connect', () => {
                clearTimeout(timeout);
                resolve();
            });
            client.once('error', (err) => reject(err));
        });
        
        javaSuccess = true;
        usedType = 'java';
        await bot.telegram.sendMessage(chatId, `✅ البوت دخل إلى السيرفر (Java)\n${host}:${port}\nالسيرفر الآن مفعّل وسأتحرك لأبقى فيه.`);
        
    } catch (javaError) {
        // إذا فشلت جافا، جرب بيدروك
        try {
            client = bedrock.createClient({
                host: host,
                port: port,
                username: `AternosBot_${Math.floor(Math.random() * 9999)}`,
                offline: true
            });
            
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('Bedrock connection timeout')), 10000);
                client.once('connect', () => {
                    clearTimeout(timeout);
                    resolve();
                });
                client.once('error', (err) => reject(err));
            });
            
            bedrockSuccess = true;
            usedType = 'bedrock';
            await bot.telegram.sendMessage(chatId, `✅ البوت دخل إلى السيرفر (Bedrock)\n${host}:${port}\nالسيرفر الآن مفعّل وسأتحرك لأبقى فيه.`);
            
        } catch (bedrockError) {
            await bot.telegram.sendMessage(chatId, `🛑 فشل الاتصال بالسيرفر ${host}:${port}\nتأكد أن السيرفر مشغّل (شغله من موقع أترنوس أولاً).`);
            return false;
        }
    }
    
    if (!client) return false;
    
    // بدء حركة البوت لمنع الطرد
    const moveInterval = startMovingBot(client, usedType, chatId);
    
    // معالج الخروج
    const onEnd = () => {
        if (activeBots[chatId]) {
            bot.telegram.sendMessage(chatId, `❌ البوت خرج من السيرفر ${host}:${port}`);
            delete activeBots[chatId];
        }
    };
    
    if (usedType === 'java') {
        client.on('end', onEnd);
        client.on('error', (err) => {
            if (!activeBots[chatId]) return;
            bot.telegram.sendMessage(chatId, `⚠️ خطأ في البوت: ${err.message}`);
        });
    } else {
        client.on('close', onEnd);
        client.on('error', (err) => {
            if (!activeBots[chatId]) return;
            bot.telegram.sendMessage(chatId, `⚠️ خطأ في البوت: ${err.message}`);
        });
    }
    
    activeBots[chatId] = {
        client: client,
        type: usedType,
        moveInterval: moveInterval,
        host: host,
        port: port
    };
    
    if (!userServers[chatId]) {
        userServers[chatId] = { host, port, version: usedType };
    }
    saveData();
    
    return true;
}

async function stopBot(chatId) {
    if (!activeBots[chatId]) {
        await bot.telegram.sendMessage(chatId, 'ℹ️ لا يوجد بوت نشط لإيقافه.');
        return false;
    }
    
    const botData = activeBots[chatId];
    clearInterval(botData.moveInterval);
    
    if (botData.type === 'java') {
        botData.client.end();
    } else {
        botData.client.close();
    }
    
    delete activeBots[chatId];
    await bot.telegram.sendMessage(chatId, '🛑 تم إيقاف البوت وإخراجه من السيرفر.');
    return true;
}

// ============= واجهة التليغرام =============
const bot = new Telegraf(BOT_TOKEN);

const mainMenu = () => Markup.inlineKeyboard([
    [Markup.button.callback('➕ إضافة سيرفر', 'add_server')],
    [Markup.button.callback('🔌 تفعيل البوت (دخول)', 'activate_bot')],
    [Markup.button.callback('🔴 إيقاف البوت (خروج)', 'deactivate_bot')],
    [Markup.button.callback('📊 حالة البوت', 'status')]
]);

bot.start(async (ctx) => {
    const chatId = ctx.chat.id;
    if (!userServers[chatId]) {
        userServers[chatId] = { host: null, port: null, version: null };
        saveData();
    }
    
    await ctx.replyWithMarkdown(`🌟 **بوت إحياء سيرفرات ماينكرافت** 🌟

أنا بوت يدخل إلى سيرفرك ويتحرك فيه حتى لا ينطرد، مما يبقي السيرفر مفعلاً.

📌 **كيف تستعملني:**
1. اضغط "➕ إضافة سيرفر"
2. أرسل عنوان السيرفر مثلاً: \`alfkera.aternos.me:14172\`
3. اضغط "🔌 تفعيل البوت"
4. سأدخل إلى السيرفر وأتحرك داخله

✅ يدعم **جافا** و **بيدروك** وجميع الإصدارات
🏊‍♂️ أتحرك في الماء لأبقى نشطاً

اختر أحد الخيارات:`, mainMenu());
});

bot.action('add_server', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.replyWithMarkdown(`📝 **أرسل عنوان السيرفر بهذا الشكل:**

\`اسم_السيرفر.aternos.me:المنفذ\`

**مثال:**
\`alfkera.aternos.me:14172\`

> ملاحظة: المنفذ للبيدروك غالباً 19132 أو 14172، ولجافا 25565`);
    ctx.session = { step: 'awaiting_server' };
});

bot.on('text', async (ctx) => {
    const chatId = ctx.chat.id;
    
    if (ctx.session?.step === 'awaiting_server') {
        const parts = ctx.message.text.split(':');
        if (parts.length !== 2 || isNaN(parseInt(parts[1]))) {
            await ctx.reply('❌ صيغة خاطئة! استخدم: `الاسم:المنفذ`\nمثال: `alfkera.aternos.me:14172`');
            delete ctx.session;
            return;
        }
        
        const host = parts[0];
        const port = parseInt(parts[1]);
        
        userServers[chatId] = { host, port, version: 'auto' };
        saveData();
        
        await ctx.replyWithMarkdown(`✅ **تم حفظ السيرفر:**

\`${host}:${port}\`

الآن اضغط "🔌 تفعيل البوت" ليدخل البوت ويحرك نفسه.`);
        delete ctx.session;
        await ctx.reply('🌟 اختر خياراً:', mainMenu());
    }
});

bot.action('activate_bot', async (ctx) => {
    await ctx.answerCbQuery();
    const chatId = ctx.chat.id;
    const server = userServers[chatId];
    
    if (!server || !server.host || !server.port) {
        await ctx.reply('❌ لم تقم بإضافة أي سيرفر بعد. استخدم "➕ إضافة سيرفر" أولاً.');
        return;
    }
    
    if (activeBots[chatId]) {
        await ctx.reply('⚠️ البوت مفعل بالفعل ومتصل بالسيرفر.');
        return;
    }
    
    await startBot(chatId, server.host, server.port, server.version);
});

bot.action('deactivate_bot', async (ctx) => {
    await ctx.answerCbQuery();
    await stopBot(ctx.chat.id);
});

bot.action('status', async (ctx) => {
    const chatId = ctx.chat.id;
    const server = userServers[chatId];
    const active = activeBots[chatId];
    
    if (!server || !server.host) {
        await ctx.reply('📭 **لا يوجد سيرفر مضاف بعد**\n\nاستخدم "➕ إضافة سيرفر" لإضافة سيرفر.', { parse_mode: 'Markdown' });
        return;
    }
    
    let statusText = `🌐 **السيرفر المخزن:** \`${server.host}:${server.port}\`\n`;
    statusText += `📌 **النوع:** ${server.version === 'java' ? 'جافا' : (server.version === 'bedrock' ? 'بيدروك' : 'تلقائي')}\n`;
    statusText += `🔌 **حالة البوت:** ${active ? '✅ **متصل** (يتحرك داخل السيرفر)' : '❌ **غير متصل**'}\n`;
    
    if (active) {
        statusText += `\n🏊 **البوت يتحرك حالياً ليبقى السيرفر مفعلاً.**`;
    }
    
    await ctx.reply(statusText, { parse_mode: 'Markdown' });
});

bot.launch();
console.log('✅ بوت التليغرام يعمل...');
console.log('يدعم جافا + بيدروك + حركة تلقائية');

process.on('SIGINT', () => {
    for (let chatId in activeBots) {
        if (activeBots[chatId]?.moveInterval) {
            clearInterval(activeBots[chatId].moveInterval);
        }
    }
    saveData();
    process.exit();
});