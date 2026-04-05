# TradingView → ProjectX Autotrader | Quick Reference

## 🔑 Secrets to Configure (Replit)
```
PROJECTX_USERNAME = your-username
PROJECTX_API_KEY = your-api-key
PROJECTX_ACCOUNT_ID = 465
TELEGRAM_BOT_TOKEN = (optional)
TELEGRAM_CHAT_ID = (optional)
```

## 📍 Webhook URL
```
https://your-replit-url.repl.co/webhook
```
Add this to TradingView Alerts → Webhook URL

## 📨 Alert Message Examples

### Market Order
```json
{
    "contract": "ES",
    "side": "buy",
    "size": 1,
    "order_type": "market"
}
```

### Limit Order
```json
{
    "contract": "ES",
    "side": "sell",
    "size": 2,
    "order_type": "limit",
    "price": 4500.50
}
```

## ✅ Test Commands

### 1. Health Check
```bash
curl https://your-replit-url.repl.co/health
```

### 2. Manual Test Order
```bash
curl -X POST https://your-replit-url.repl.co/test-order \
  -H "Content-Type: application/json" \
  -d '{"contract": "ES", "side": "buy", "size": 1}'
```

### 3. Simulate Webhook
```bash
curl -X POST https://your-replit-url.repl.co/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "contract": "ES",
    "side": "buy",
    "size": 1,
    "order_type": "market"
  }'
```

## 📊 Supported Contracts
ES, NQ, YM, MES, MNQ (or custom ProjectX contract IDs)

## 🎯 Pine Script Template
```pine
alertmessage = '{"contract": "ES", "side": "buy", "size": 1, "order_type": "market"}'

if strategy.long
    alert(alertmessage, alert.freq_once_per_bar_close)
```

## 🚦 Status Codes
- **200** - Order placed successfully ✓
- **400** - Bad request (check JSON format)
- **401** - Unauthorized (check API credentials)
- **500** - Server error (check logs)

## 🔍 Debugging
1. Check Replit **Logs** tab for detailed output
2. Look for: ✓ Order placed or ✗ Order failed
3. Verify contract symbol exists in ProjectX
4. Confirm PROJECTX_ACCOUNT_ID is correct

## ⚠️ Safety Checklist
- [ ] Test with size=1 first
- [ ] Monitor logs during live trading
- [ ] Use small timeframes for initial testing
- [ ] Have kill-switch ready (disable TradingView alerts)
- [ ] Verify orders in ProjectX account
