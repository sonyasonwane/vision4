from fastapi import FastAPI, APIRouter, HTTPException, File, UploadFile
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional
import uuid
from datetime import datetime
import base64
from io import BytesIO
from PIL import Image
import asyncio
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ.get('MONGO_URL', 'mongodb://localhost:27017')
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ.get('DB_NAME', 'test_database')]

# Get Emergent LLM Key
EMERGENT_LLM_KEY = os.environ.get('EMERGENT_LLM_KEY', '')

# Create the main app
app = FastAPI()
api_router = APIRouter(prefix="/api")

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# ==================== MODELS ====================

class User(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    phone: str
    created_at: datetime = Field(default_factory=datetime.utcnow)

class UserCreate(BaseModel):
    name: str
    phone: str

class EmergencyContact(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    name: str
    phone: str
    relationship: str
    priority: int = 1
    created_at: datetime = Field(default_factory=datetime.utcnow)

class EmergencyContactCreate(BaseModel):
    user_id: str
    name: str
    phone: str
    relationship: str
    priority: int = 1

class NavigationSession(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    start_location: dict
    destination: Optional[dict] = None
    destination_name: Optional[str] = None
    status: str = "active"  # active, completed, cancelled
    mode: str = "online"  # online, offline
    started_at: datetime = Field(default_factory=datetime.utcnow)
    completed_at: Optional[datetime] = None

class NavigationSessionCreate(BaseModel):
    user_id: str
    start_location: dict
    destination: Optional[dict] = None
    destination_name: Optional[str] = None
    mode: str = "online"

class LocationLog(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    session_id: Optional[str] = None
    latitude: float
    longitude: float
    accuracy: Optional[float] = None
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class LocationLogCreate(BaseModel):
    user_id: str
    session_id: Optional[str] = None
    latitude: float
    longitude: float
    accuracy: Optional[float] = None

class AlertHistory(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    session_id: Optional[str] = None
    alert_type: str  # obstacle, emergency, warning
    message: str
    location: Optional[dict] = None
    priority: str = "medium"  # low, medium, high, critical
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class AlertHistoryCreate(BaseModel):
    user_id: str
    session_id: Optional[str] = None
    alert_type: str
    message: str
    location: Optional[dict] = None
    priority: str = "medium"

class ObstacleDetectionRequest(BaseModel):
    image_base64: str
    user_id: str
    session_id: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None

class ObstacleDetectionResponse(BaseModel):
    obstacles: List[dict]
    safe_direction: Optional[str] = None
    warning_level: str  # safe, caution, danger, critical
    audio_message: str

class EmergencyAlert(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    user_id: str
    location: dict
    message: str
    contacts_notified: List[str] = []
    status: str = "active"  # active, resolved
    created_at: datetime = Field(default_factory=datetime.utcnow)
    resolved_at: Optional[datetime] = None

class EmergencyAlertCreate(BaseModel):
    user_id: str
    latitude: float
    longitude: float
    message: Optional[str] = "Emergency assistance needed"

# ==================== USER ROUTES ====================

@api_router.post("/users", response_model=User)
async def create_user(user: UserCreate):
    user_dict = user.model_dump()
    user_obj = User(**user_dict)
    await db.users.insert_one(user_obj.model_dump())
    return user_obj

@api_router.get("/users/{user_id}", response_model=User)
async def get_user(user_id: str):
    user = await db.users.find_one({"id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return User(**user)

# ==================== EMERGENCY CONTACT ROUTES ====================

@api_router.post("/emergency-contacts", response_model=EmergencyContact)
async def create_emergency_contact(contact: EmergencyContactCreate):
    contact_dict = contact.model_dump()
    contact_obj = EmergencyContact(**contact_dict)
    await db.emergency_contacts.insert_one(contact_obj.model_dump())
    return contact_obj

@api_router.get("/emergency-contacts/{user_id}", response_model=List[EmergencyContact])
async def get_emergency_contacts(user_id: str):
    contacts = await db.emergency_contacts.find({"user_id": user_id}).sort("priority", 1).to_list(100)
    return [EmergencyContact(**contact) for contact in contacts]

@api_router.delete("/emergency-contacts/{contact_id}")
async def delete_emergency_contact(contact_id: str):
    result = await db.emergency_contacts.delete_one({"id": contact_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Contact not found")
    return {"message": "Contact deleted successfully"}

# ==================== NAVIGATION SESSION ROUTES ====================

@api_router.post("/navigation-sessions", response_model=NavigationSession)
async def create_navigation_session(session: NavigationSessionCreate):
    session_dict = session.model_dump()
    session_obj = NavigationSession(**session_dict)
    await db.navigation_sessions.insert_one(session_obj.model_dump())
    return session_obj

@api_router.get("/navigation-sessions/{session_id}", response_model=NavigationSession)
async def get_navigation_session(session_id: str):
    session = await db.navigation_sessions.find_one({"id": session_id})
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return NavigationSession(**session)

@api_router.patch("/navigation-sessions/{session_id}")
async def update_navigation_session(session_id: str, status: str):
    update_data = {"status": status}
    if status in ["completed", "cancelled"]:
        update_data["completed_at"] = datetime.utcnow()
    
    result = await db.navigation_sessions.update_one(
        {"id": session_id},
        {"$set": update_data}
    )
    if result.modified_count == 0:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"message": "Session updated successfully"}

@api_router.get("/navigation-sessions/user/{user_id}", response_model=List[NavigationSession])
async def get_user_navigation_sessions(user_id: str, limit: int = 20):
    sessions = await db.navigation_sessions.find(
        {"user_id": user_id}
    ).sort("started_at", -1).limit(limit).to_list(limit)
    return [NavigationSession(**session) for session in sessions]

# ==================== LOCATION LOG ROUTES ====================

@api_router.post("/location-logs", response_model=LocationLog)
async def create_location_log(log: LocationLogCreate):
    log_dict = log.model_dump()
    log_obj = LocationLog(**log_dict)
    await db.location_logs.insert_one(log_obj.model_dump())
    return log_obj

@api_router.post("/location-logs/batch")
async def create_location_logs_batch(logs: List[LocationLogCreate]):
    log_objects = [LocationLog(**log.model_dump()) for log in logs]
    log_dicts = [log.model_dump() for log in log_objects]
    await db.location_logs.insert_many(log_dicts)
    return {"message": f"Created {len(log_objects)} location logs"}

# ==================== ALERT HISTORY ROUTES ====================

@api_router.post("/alerts", response_model=AlertHistory)
async def create_alert(alert: AlertHistoryCreate):
    alert_dict = alert.model_dump()
    alert_obj = AlertHistory(**alert_dict)
    await db.alert_history.insert_one(alert_obj.model_dump())
    return alert_obj

@api_router.get("/alerts/user/{user_id}", response_model=List[AlertHistory])
async def get_user_alerts(user_id: str, limit: int = 50):
    alerts = await db.alert_history.find(
        {"user_id": user_id}
    ).sort("timestamp", -1).limit(limit).to_list(limit)
    return [AlertHistory(**alert) for alert in alerts]

# ==================== AI VISION OBSTACLE DETECTION ====================

@api_router.post("/detect-obstacles", response_model=ObstacleDetectionResponse)
async def detect_obstacles(request: ObstacleDetectionRequest):
    try:
        # Create chat instance for vision analysis
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"vision_{request.user_id}_{datetime.utcnow().timestamp()}",
            system_message="You are an AI vision assistant for visually impaired users. Analyze images for obstacles and provide safe navigation guidance. Be concise and clear."
        )
        chat.with_model("openai", "gpt-5.2")
        
        # Create image content
        image_content = ImageContent(image_base64=request.image_base64)
        
        # Create vision prompt
        vision_prompt = """Analyze this image for navigation safety. Identify:
1. OBSTACLES: List all obstacles (people, vehicles, poles, stairs, curbs, walls, doors, etc.)
2. DISTANCE: Estimate distance for each obstacle (immediate <2m, near 2-5m, far >5m)
3. MOVEMENT: Note if any obstacles are moving
4. SAFE DIRECTION: Recommend safest walking direction (forward, left, right, stop)
5. WARNING LEVEL: Rate danger level (safe, caution, danger, critical)

Provide response in JSON format:
{
  "obstacles": [{"type": "person", "distance": "near", "direction": "front-left", "moving": false}],
  "safe_direction": "right",
  "warning_level": "caution",
  "description": "Brief description for audio feedback"
}"""
        
        user_message = UserMessage(
            text=vision_prompt,
            file_contents=[image_content]
        )
        
        # Get AI response
        response = await chat.send_message(user_message)
        
        # Parse response
        import json
        try:
            # Try to extract JSON from response
            response_text = response.strip()
            if "```json" in response_text:
                response_text = response_text.split("```json")[1].split("```")[0].strip()
            elif "```" in response_text:
                response_text = response_text.split("```")[1].split("```")[0].strip()
            
            result = json.loads(response_text)
        except:
            # Fallback parsing
            result = {
                "obstacles": [],
                "safe_direction": "forward",
                "warning_level": "safe",
                "description": response[:200]
            }
        
        # Generate audio message
        audio_message = generate_audio_message(result)
        
        # Log alert if needed
        if result.get("warning_level") in ["danger", "critical"]:
            alert = AlertHistoryCreate(
                user_id=request.user_id,
                session_id=request.session_id,
                alert_type="obstacle",
                message=audio_message,
                location={"latitude": request.latitude, "longitude": request.longitude} if request.latitude else None,
                priority=result.get("warning_level")
            )
            await create_alert(alert)
        
        return ObstacleDetectionResponse(
            obstacles=result.get("obstacles", []),
            safe_direction=result.get("safe_direction"),
            warning_level=result.get("warning_level", "safe"),
            audio_message=audio_message
        )
        
    except Exception as e:
        logger.error(f"Obstacle detection error: {str(e)}")
        # Return safe fallback response
        return ObstacleDetectionResponse(
            obstacles=[],
            safe_direction="stop",
            warning_level="caution",
            audio_message="Unable to analyze surroundings. Please proceed with caution."
        )

def generate_audio_message(result: dict) -> str:
    """Generate clear audio message for user"""
    warning_level = result.get("warning_level", "safe")
    obstacles = result.get("obstacles", [])
    safe_direction = result.get("safe_direction", "forward")
    
    if warning_level == "critical":
        return f"STOP! Critical danger ahead. {len(obstacles)} obstacles detected."
    elif warning_level == "danger":
        urgent_obstacles = [o for o in obstacles if o.get("distance") == "immediate"]
        if urgent_obstacles:
            obstacle_types = ", ".join([o["type"] for o in urgent_obstacles[:2]])
            return f"Warning! {obstacle_types} immediately ahead. Turn {safe_direction}."
        return f"Danger ahead. Turn {safe_direction}."
    elif warning_level == "caution":
        if obstacles:
            obstacle_types = ", ".join([o["type"] for o in obstacles[:2]])
            return f"Caution. {obstacle_types} detected. {safe_direction} is safer."
        return f"Proceed with caution. {safe_direction} is recommended."
    else:
        return "Path is clear. Safe to proceed forward."

# ==================== EMERGENCY ALERT ROUTES ====================

@api_router.post("/emergency-alert", response_model=EmergencyAlert)
async def trigger_emergency_alert(alert: EmergencyAlertCreate):
    # Get user's emergency contacts
    contacts = await get_emergency_contacts(alert.user_id)
    
    alert_obj = EmergencyAlert(
        user_id=alert.user_id,
        location={"latitude": alert.latitude, "longitude": alert.longitude},
        message=alert.message,
        contacts_notified=[c.phone for c in contacts]
    )
    
    await db.emergency_alerts.insert_one(alert_obj.model_dump())
    
    # Log critical alert
    alert_log = AlertHistoryCreate(
        user_id=alert.user_id,
        alert_type="emergency",
        message=alert.message,
        location={"latitude": alert.latitude, "longitude": alert.longitude},
        priority="critical"
    )
    await create_alert(alert_log)
    
    return alert_obj

@api_router.get("/emergency-alert/user/{user_id}", response_model=List[EmergencyAlert])
async def get_user_emergency_alerts(user_id: str):
    alerts = await db.emergency_alerts.find(
        {"user_id": user_id}
    ).sort("created_at", -1).to_list(50)
    return [EmergencyAlert(**alert) for alert in alerts]

# ==================== HEALTH CHECK ====================

@api_router.get("/")
async def root():
    return {"message": "AI Navigation System API", "status": "running"}

@api_router.get("/health")
async def health_check():
    try:
        # Check MongoDB connection
        await db.command("ping")
        return {
            "status": "healthy",
            "database": "connected",
            "vision_ai": "available" if EMERGENT_LLM_KEY else "unavailable"
        }
    except Exception as e:
        return {
            "status": "unhealthy",
            "error": str(e)
        }

# Include router
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
