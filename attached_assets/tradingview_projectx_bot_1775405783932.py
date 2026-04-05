"""
TradingView → ProjectX Autotrader
Receives TradingView webhook alerts and executes orders on ProjectX
"""

import os
import json
import requests
import logging
from datetime import datetime
from flask import Flask, request, jsonify
from functools import wraps
import hmac
import hashlib

# ============================================================================
# CONFIGURATION
# ============================================================================

app = Flask(__name__)

# ProjectX API Details
PROJECTX_API_BASE = "https://api.thefuturesdesk.projectx.com"
PROJECTX_AUTH_URL = f"{PROJECTX_API_BASE}/api/Auth/loginKey"
PROJECTX_ORDER_URL = f"{PROJECTX_API_BASE}/api/Order/place"

# Environment variables (set these in Replit Secrets)
PROJECTX_USERNAME = os.getenv("PROJECTX_USERNAME")
PROJECTX_API_KEY = os.getenv("PROJECTX_API_KEY")
PROJECTX_ACCOUNT_ID = int(os.getenv("PROJECTX_ACCOUNT_ID", "0"))
WEBHOOK_SECRET = os.getenv("WEBHOOK_SECRET", "")  # Optional: for validating TradingView
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN")
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID")

# Logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# ============================================================================
# SESSION MANAGEMENT
# ============================================================================

class ProjectXSession:
    """Manages ProjectX API authentication and token refresh"""
    
    def __init__(self):
        self.token = None
        self.last_auth_time = None
    
    def authenticate(self):
        """Get session token from ProjectX"""
        try:
            payload = {
                "userName": PROJECTX_USERNAME,
                "apiKey": PROJECTX_API_KEY
            }
            response = requests.post(PROJECTX_AUTH_URL, json=payload, timeout=10)
            response.raise_for_status()
            
            data = response.json()
            if data.get("success"):
                self.token = data.get("token")
                self.last_auth_time = datetime.now()
                logger.info("✓ ProjectX authentication successful")
                return True
            else:
                logger.error(f"✗ ProjectX auth failed: {data.get('errorMessage')}")
                return False
        except Exception as e:
            logger.error(f"✗ Authentication error: {str(e)}")
            return False
    
    def get_token(self):
        """Return valid token, re-authenticate if needed"""
        if not self.token:
            self.authenticate()
        return self.token


# Initialize session
px_session = ProjectXSession()

# ============================================================================
# TELEGRAM NOTIFICATIONS
# ============================================================================

def send_telegram(message: str):
    """Send notification to Telegram"""
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return
    
    try:
        url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
        payload = {
            "chat_id": TELEGRAM_CHAT_ID,
            "text": message,
            "parse_mode": "HTML"
        }
        requests.post(url, json=payload, timeout=5)
    except Exception as e:
        logger.error(f"Telegram error: {str(e)}")


# ============================================================================
# ORDER PLACEMENT
# ============================================================================

def place_order(contract_id: str, side: int, size: int, order_type: int, 
                limit_price: float = None, stop_price: float = None) -> dict:
    """
    Place order on ProjectX
    
    Args:
        contract_id: Contract symbol (e.g., "ES", "NQ", "CON.F.US.ES.M25")
        side: 0=Buy, 1=Sell
        size: Order quantity
        order_type: 1=Limit, 2=Market, 4=Stop, 5=TrailingStop
        limit_price: Price for limit orders
        stop_price: Price for stop orders
    
    Returns:
        dict with order details or error
    """
    
    token = px_session.get_token()
    if not token:
        logger.error("No valid ProjectX token")
        return {"success": False, "error": "Authentication failed"}
    
    # Map contract symbols to ProjectX contract IDs if needed
    # Example: "ES" -> "CON.F.US.ES.M25" (you may need to adjust)
    contract_map = {
        "ES": "ES",  # Adjust to actual ProjectX contract ID
        "NQ": "NQ",
        "YM": "YM",
        "MES": "MES",
        "MNQ": "MNQ",
    }
    
    contract_id = contract_map.get(contract_id, contract_id)
    
    payload = {
        "accountId": PROJECTX_ACCOUNT_ID,
        "contractId": contract_id,
        "type": order_type,  # 1=Limit, 2=Market
        "side": side,  # 0=Buy, 1=Sell
        "size": size,
        "limitPrice": limit_price,
        "stopPrice": stop_price,
        "trailPrice": None,
        "customTag": None,
        "stopLossBracket": None,
        "takeProfitBracket": None
    }
    
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json"
    }
    
    try:
        response = requests.post(
            PROJECTX_ORDER_URL,
            json=payload,
            headers=headers,
            timeout=10
        )
        response.raise_for_status()
        
        result = response.json()
        
        if result.get("success"):
            order_id = result.get("orderId")
            logger.info(f"✓ Order placed: ID={order_id}, Contract={contract_id}, "
                       f"Side={'BUY' if side == 0 else 'SELL'}, Size={size}")
            
            # Send Telegram notification
            side_text = "🟢 BUY" if side == 0 else "🔴 SELL"
            send_telegram(
                f"<b>✓ Order Executed</b>\n"
                f"<b>Order ID:</b> {order_id}\n"
                f"<b>Contract:</b> {contract_id}\n"
                f"<b>Side:</b> {side_text}\n"
                f"<b>Size:</b> {size}"
            )
            
            return {
                "success": True,
                "order_id": order_id,
                "contract": contract_id,
                "side": side,
                "size": size
            }
        else:
            error_msg = result.get("errorMessage", "Unknown error")
            logger.error(f"✗ Order failed: {error_msg}")
            send_telegram(f"<b>✗ Order Failed</b>\n{error_msg}")
            return {"success": False, "error": error_msg}
    
    except requests.exceptions.RequestException as e:
        logger.error(f"✗ Request error: {str(e)}")
        send_telegram(f"<b>✗ API Error</b>\n{str(e)}")
        return {"success": False, "error": str(e)}


# ============================================================================
# WEBHOOK VALIDATION
# ============================================================================

def validate_webhook(f):
    """Decorator to validate TradingView webhook signature (optional)"""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if WEBHOOK_SECRET:
            signature = request.headers.get("X-TV-Signature", "")
            body = request.get_data()
            expected_sig = hmac.new(
                WEBHOOK_SECRET.encode(),
                body,
                hashlib.sha256
            ).hexdigest()
            
            if not hmac.compare_digest(signature, expected_sig):
                logger.warning("Invalid webhook signature")
                return jsonify({"error": "Invalid signature"}), 401
        
        return f(*args, **kwargs)
    
    return decorated_function


# ============================================================================
# WEBHOOK ENDPOINTS
# ============================================================================

@app.route("/health", methods=["GET"])
def health():
    """Health check endpoint"""
    return jsonify({"status": "online"}), 200


@app.route("/webhook", methods=["POST"])
@validate_webhook
def webhook():
    """
    Main webhook endpoint for TradingView alerts
    
    Expected JSON format from TradingView:
    {
        "contract": "ES",
        "side": "buy",           // or "sell"
        "size": 1,
        "price": 4500.50,        // optional, for limit orders
        "order_type": "market"   // "market" or "limit"
    }
    """
    
    try:
        data = request.get_json()
        logger.info(f"Webhook received: {json.dumps(data)}")
        
        # Parse required fields
        contract = data.get("contract", "").upper()
        side_str = data.get("side", "").lower()
        size = int(data.get("size", 1))
        order_type_str = data.get("order_type", "market").lower()
        price = data.get("price")
        
        # Validation
        if not contract:
            return jsonify({"error": "Missing 'contract'"}), 400
        if side_str not in ["buy", "sell"]:
            return jsonify({"error": "Invalid 'side' (use 'buy' or 'sell')"}), 400
        if size <= 0:
            return jsonify({"error": "Invalid 'size'"}), 400
        
        # Map side
        side = 0 if side_str == "buy" else 1
        
        # Map order type
        order_type = 1 if order_type_str == "limit" else 2  # 1=Limit, 2=Market
        
        # For limit orders, price is required
        if order_type == 1 and not price:
            return jsonify({"error": "Limit orders require 'price'"}), 400
        
        # Place the order
        result = place_order(
            contract_id=contract,
            side=side,
            size=size,
            order_type=order_type,
            limit_price=price if order_type == 1 else None
        )
        
        if result.get("success"):
            return jsonify(result), 200
        else:
            return jsonify(result), 400
    
    except json.JSONDecodeError:
        logger.error("Invalid JSON in webhook")
        return jsonify({"error": "Invalid JSON"}), 400
    except Exception as e:
        logger.error(f"Webhook error: {str(e)}")
        return jsonify({"error": str(e)}), 500


@app.route("/test-order", methods=["POST"])
def test_order():
    """
    Test endpoint to manually place an order
    POST with JSON: {"contract": "ES", "side": "buy", "size": 1}
    """
    try:
        data = request.get_json()
        contract = data.get("contract", "ES")
        side = 0 if data.get("side", "buy").lower() == "buy" else 1
        size = int(data.get("size", 1))
        
        result = place_order(contract, side, size, order_type=2)
        return jsonify(result), 200 if result.get("success") else 400
    
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ============================================================================
# STARTUP / INITIALIZATION
# ============================================================================

@app.before_request
def init():
    """Ensure we're authenticated before processing requests"""
    if request.path in ["/health", "/"]:
        return
    
    if not px_session.get_token():
        logger.error("Failed to authenticate with ProjectX")
        return jsonify({"error": "Authentication failed"}), 500


@app.route("/", methods=["GET"])
def index():
    """Welcome page with API instructions"""
    instructions = """
    <h1>TradingView → ProjectX Autotrader</h1>
    <h2>Setup Instructions:</h2>
    <ol>
        <li>Set environment variables (Replit Secrets):
            <ul>
                <li>PROJECTX_USERNAME</li>
                <li>PROJECTX_API_KEY</li>
                <li>PROJECTX_ACCOUNT_ID</li>
                <li>TELEGRAM_BOT_TOKEN (optional)</li>
                <li>TELEGRAM_CHAT_ID (optional)</li>
            </ul>
        </li>
        <li>In TradingView, add webhook alert to: <code>https://your-replit-url.repl.co/webhook</code></li>
        <li>Send alert as JSON:
            <pre>{
    "contract": "ES",
    "side": "buy",
    "size": 1,
    "order_type": "market"
}</pre>
        </li>
    </ol>
    
    <h2>Endpoints:</h2>
    <ul>
        <li><code>GET /health</code> - Health check</li>
        <li><code>POST /webhook</code> - TradingView alerts (main endpoint)</li>
        <li><code>POST /test-order</code> - Manual test order</li>
    </ul>
    """
    return instructions


if __name__ == "__main__":
    # Authenticate on startup
    px_session.authenticate()
    
    # Run Flask (Replit automatically handles URL)
    app.run(host="0.0.0.0", port=5000, debug=False)
