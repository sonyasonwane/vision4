import { StyleSheet, View, TouchableOpacity, Text, Alert, Platform } from "react-native";
import { CameraView, useCameraPermissions, CameraType } from "expo-camera";
import { useState, useEffect, useRef } from "react";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import * as Speech from "expo-speech";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import axios from "axios";
import { useStore } from "./store";

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL;

export default function Camera() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [locationPermission, setLocationPermission] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [lastAnalysis, setLastAnalysis] = useState<any>(null);
  const [isActive, setIsActive] = useState(false);
  const cameraRef = useRef<any>(null);
  const analysisInterval = useRef<any>(null);
  const { userId, isOnlineMode, currentSession } = useStore();

  useEffect(() => {
    requestLocationPermission();
    Speech.speak("Camera mode. Tap analyze button to detect obstacles.");
    
    return () => {
      if (analysisInterval.current) {
        clearInterval(analysisInterval.current);
      }
      Speech.stop();
    };
  }, []);

  const requestLocationPermission = async () => {
    const { status } = await Location.requestForegroundPermissionsAsync();
    setLocationPermission(status === "granted");
  };

  if (!permission) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.permissionContainer}>
          <Text style={styles.message}>Requesting camera permission...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.permissionContainer}>
          <Ionicons name="camera-off" size={64} color="#F44336" />
          <Text style={styles.message}>Camera access is required</Text>
          <TouchableOpacity style={styles.permissionButton} onPress={requestPermission}>
            <Text style={styles.permissionButtonText}>Grant Permission</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const captureAndAnalyze = async () => {
    if (!cameraRef.current || isAnalyzing) return;

    try {
      setIsAnalyzing(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      Speech.speak("Analyzing surroundings...");

      // Capture photo
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.5,
        base64: true,
      });

      if (!photo.base64) {
        throw new Error("Failed to capture image");
      }

      // Get location
      let location = null;
      if (locationPermission) {
        const loc = await Location.getCurrentPositionAsync({});
        location = {
          latitude: loc.coords.latitude,
          longitude: loc.coords.longitude,
        };
      }

      // Send to backend for analysis (only if online mode)
      if (isOnlineMode) {
        const response = await axios.post(`${BACKEND_URL}/api/detect-obstacles`, {
          image_base64: photo.base64,
          user_id: userId || "demo_user",
          session_id: currentSession?.id,
          latitude: location?.latitude,
          longitude: location?.longitude,
        }, {
          timeout: 10000
        });

        const result = response.data;
        setLastAnalysis(result);

        // Haptic feedback based on warning level
        if (result.warning_level === "critical" || result.warning_level === "danger") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        } else if (result.warning_level === "caution") {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        } else {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }

        // Speak the audio message
        Speech.speak(result.audio_message, {
          language: "en",
          pitch: 1.0,
          rate: 0.9,
        });
      } else {
        // Offline mode - basic analysis
        Speech.speak("Offline mode. Using basic detection. Please proceed with caution.");
        setLastAnalysis({
          warning_level: "caution",
          audio_message: "Offline mode active. Limited obstacle detection."
        });
      }

    } catch (error: any) {
      console.error("Analysis error:", error);
      Speech.speak("Analysis failed. Please try again.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const startContinuousAnalysis = () => {
    setIsActive(true);
    Speech.speak("Continuous monitoring started");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);

    analysisInterval.current = setInterval(() => {
      captureAndAnalyze();
    }, 3000); // Analyze every 3 seconds
  };

  const stopContinuousAnalysis = () => {
    setIsActive(false);
    Speech.speak("Continuous monitoring stopped");
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    
    if (analysisInterval.current) {
      clearInterval(analysisInterval.current);
      analysisInterval.current = null;
    }
  };

  const getWarningColor = (level: string) => {
    switch (level) {
      case "critical": return "#B71C1C";
      case "danger": return "#F44336";
      case "caution": return "#FF9800";
      case "safe": return "#4CAF50";
      default: return "#2196F3";
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => {
            stopContinuousAnalysis();
            Speech.stop();
            router.back();
          }}
        >
          <Ionicons name="arrow-back" size={28} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Live Navigation</Text>
        <View style={styles.modeIndicator}>
          <View style={[styles.modeDot, { backgroundColor: isOnlineMode ? "#4CAF50" : "#FF9800" }]} />
          <Text style={styles.modeText}>{isOnlineMode ? "Online" : "Offline"}</Text>
        </View>
      </View>

      <View style={styles.cameraContainer}>
        <CameraView
          style={styles.camera}
          ref={cameraRef}
          facing="back"
        >
          {lastAnalysis && (
            <View style={[styles.statusOverlay, { backgroundColor: getWarningColor(lastAnalysis.warning_level) + "CC" }]}>
              <Text style={styles.statusText}>{lastAnalysis.warning_level?.toUpperCase()}</Text>
              {lastAnalysis.obstacles && lastAnalysis.obstacles.length > 0 && (
                <Text style={styles.obstacleCount}>
                  {lastAnalysis.obstacles.length} Obstacle{lastAnalysis.obstacles.length > 1 ? "s" : ""}
                </Text>
              )}
            </View>
          )}
        </CameraView>
      </View>

      <View style={styles.controls}>
        {!isActive ? (
          <>
            <TouchableOpacity
              style={[styles.analyzeButton, isAnalyzing && styles.analyzeButtonDisabled]}
              onPress={captureAndAnalyze}
              disabled={isAnalyzing}
              onLongPress={() => Speech.speak("Analyze once. Takes a photo and analyzes obstacles.")}
            >
              <Ionicons name="scan" size={32} color="#fff" />
              <Text style={styles.buttonText}>
                {isAnalyzing ? "Analyzing..." : "Analyze Now"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.continuousButton}
              onPress={startContinuousAnalysis}
              onLongPress={() => Speech.speak("Start continuous monitoring. Analyzes every 3 seconds.")}
            >
              <Ionicons name="play" size={32} color="#fff" />
              <Text style={styles.buttonText}>Start Monitoring</Text>
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity
            style={styles.stopButton}
            onPress={stopContinuousAnalysis}
            onLongPress={() => Speech.speak("Stop continuous monitoring")}
          >
            <Ionicons name="stop" size={32} color="#fff" />
            <Text style={styles.buttonText}>Stop Monitoring</Text>
          </TouchableOpacity>
        )}
      </View>

      {lastAnalysis && (
        <View style={styles.resultContainer}>
          <Text style={styles.resultTitle}>Last Analysis:</Text>
          <Text style={styles.resultMessage}>{lastAnalysis.audio_message}</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    backgroundColor: "#1a1a1a",
  },
  backButton: {
    padding: 8,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "600",
    color: "#fff",
  },
  modeIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  modeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  modeText: {
    fontSize: 12,
    color: "#B0B0B0",
  },
  cameraContainer: {
    flex: 1,
  },
  camera: {
    flex: 1,
  },
  statusOverlay: {
    position: "absolute",
    top: 20,
    left: 20,
    right: 20,
    padding: 16,
    borderRadius: 12,
    alignItems: "center",
  },
  statusText: {
    fontSize: 24,
    fontWeight: "800",
    color: "#fff",
  },
  obstacleCount: {
    fontSize: 16,
    color: "#fff",
    marginTop: 4,
  },
  controls: {
    padding: 20,
    gap: 12,
  },
  analyzeButton: {
    backgroundColor: "#2196F3",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    borderRadius: 16,
    gap: 12,
  },
  analyzeButtonDisabled: {
    backgroundColor: "#424242",
  },
  continuousButton: {
    backgroundColor: "#4CAF50",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    borderRadius: 16,
    gap: 12,
  },
  stopButton: {
    backgroundColor: "#F44336",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
    borderRadius: 16,
    gap: 12,
  },
  buttonText: {
    fontSize: 18,
    fontWeight: "700",
    color: "#fff",
  },
  resultContainer: {
    backgroundColor: "#1a1a1a",
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: "#333",
  },
  resultTitle: {
    fontSize: 14,
    color: "#B0B0B0",
    marginBottom: 8,
  },
  resultMessage: {
    fontSize: 16,
    color: "#fff",
    lineHeight: 24,
  },
  permissionContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
    gap: 20,
  },
  message: {
    fontSize: 18,
    color: "#fff",
    textAlign: "center",
  },
  permissionButton: {
    backgroundColor: "#2196F3",
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 12,
  },
  permissionButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#fff",
  },
});
