import { Client, LocalAuth } from 'whatsapp-web.js';
import qrcode from 'qrcode-terminal';
import { GoogleGenerativeAI } from '@google/generative-ai';
import 'dotenv/config';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || 'YOUR_API_KEY');
const model = genAI.getGenerativeModel({ 
  model: process.env.GEMINI_MODEL || "gemini-1.5-flash" 
});

const client = new Client({ 
  authStrategy: new LocalAuth() 
});

client.on('qr', qr => qrcode.generate(qr, { small: true }));
client.on('ready', () => console.log(`✅ Bot ready! Use prefix "${process.env.BOT_PREFIX || '.ia'}"`));

const PREFIX = process.env.BOT_PREFIX || '.ia';

client.on('message_create', async msg => {
  // Ignore group messages for now
  if (msg.from.includes('@g.us')) return;
  
  // Check prefix
  if (!msg.body.startsWith(PREFIX)) return;

  const question = msg.body.slice(PREFIX.length).trim();
  if (!question) return;

  try {
    const result = await model.generateContent(question);
    let text = result.response.text();

    // Clean markdown formatting for WhatsApp
    text = text
      .replace(/\*\*/g, '')
      .replace(/\*/g, '')
      .replace(/_/g, '')
      .replace(/~/g, '')
      .replace(/`/g, '');

    await msg.reply(text);
  } catch (error) {
    console.error('❌ Error:', error);
    await msg.reply('❌ Oops! Something went wrong. Try again later.');
  }
});

client.initialize();