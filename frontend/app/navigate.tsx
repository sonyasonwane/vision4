import { StyleSheet, View, TouchableOpacity, Text, TextInput, ScrollView, Alert } from "react-native";
import { useState, useEffect } from "react";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import * as Speech from "expo-speech";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import axios from "axios";
import { useStore } from "./store";

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL;

export default function Navigate() {
  const router = useRouter();
  const [destination, setDestination] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [nearbyStops, setNearbyStops] = useState<any[]>([]);
  const [currentLocation, setCurrentLocation] = useState<any>(null);
  const [isNavigating, setIsNavigating] = useState(false);
  const [loading, setLoading] = useState(false);
  const { userId, isOnlineMode, currentSession, setCurrentSession } = useStore();

  useEffect(() => {
    Speech.speak("Navigation. Find routes and nearby transport stops.");
    getCurrentLocation();
  }, []);

  const getCurrentLocation = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Speech.speak("Location permission required for navigation.");
        return;
      }

      const location = await Location.getCurrentPositionAsync({});
      setCurrentLocation({
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      });
      
      // Find nearby transport stops
      findNearbyStops(location.coords.latitude, location.coords.longitude);
    } catch (error) {
      console.error("Location error:", error);
      Speech.speak("Unable to get current location.");
    }
  };

  const findNearbyStops = async (lat: number, lon: number) => {
    setLoading(true);
    try {
      // Using Overpass API to find nearby transport stops
      const radius = 500; // 500 meters
      const query = `
        [out:json];
        (
          node["highway"="bus_stop"](around:${radius},${lat},${lon});
          node["railway"="station"](around:${radius},${lat},${lon});
          node["railway"="tram_stop"](around:${radius},${lat},${lon});
        );
        out body;
      `;

      const response = await axios.post(
        "https://overpass-api.de/api/interpreter",
        query,
        {
          headers: { "Content-Type": "text/plain" },
          timeout: 10000,
        }
      );

      if (response.data && response.data.elements) {
        const stops = response.data.elements.map((el: any) => ({
          id: el.id,
          name: el.tags?.name || "Unnamed Stop",
          type: el.tags?.highway === "bus_stop" ? "Bus" : el.tags?.railway || "Transit",
          lat: el.lat,
          lon: el.lon,
          distance: calculateDistance(lat, lon, el.lat, el.lon),
        }));

        stops.sort((a: any, b: any) => a.distance - b.distance);
        setNearbyStops(stops.slice(0, 10));

        if (stops.length > 0) {
          Speech.speak(`Found ${stops.length} nearby transport stops.`);
        } else {
          Speech.speak("No transport stops found nearby.");
        }
      }
    } catch (error) {
      console.error("Overpass API error:", error);
      Speech.speak("Unable to search nearby stops.");
    } finally {
      setLoading(false);
    }
  };

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371e3; // Earth radius in meters
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;

    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return Math.round(R * c);
  };

  const startNavigation = async (dest: any) => {
    if (!currentLocation) {
      Speech.speak("Getting your location first.");
      await getCurrentLocation();
      return;
    }

    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setIsNavigating(true);

      // Create navigation session
      const response = await axios.post(`${BACKEND_URL}/api/navigation-sessions`, {
        user_id: userId || "demo_user",
        start_location: currentLocation,
        destination: dest,
        destination_name: dest.name || "Selected destination",
        mode: isOnlineMode ? "online" : "offline",
      });

      setCurrentSession(response.data);
      Speech.speak(`Navigation started to ${dest.name}. Distance ${dest.distance} meters.`);
      
      // Open camera for live navigation
      router.push("/camera");
    } catch (error) {
      console.error("Navigation error:", error);
      Speech.speak("Failed to start navigation. Please try again.");
    } finally {
      setIsNavigating(false);
    }
  };

  const speakStopDetails = (stop: any) => {
    Speech.speak(
      `${stop.name}. ${stop.type} stop. ${stop.distance} meters away.`,
      { language: "en", pitch: 1.0, rate: 0.9 }
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => {
            Speech.stop();
            router.back();
          }}
        >
          <Ionicons name="arrow-back" size={28} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Navigation</Text>
        <TouchableOpacity
          style={styles.refreshButton}
          onPress={getCurrentLocation}
        >
          <Ionicons name="refresh" size={24} color="#fff" />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.content}>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Your Location</Text>
          {currentLocation ? (
            <View style={styles.locationCard}>
              <Ionicons name="location" size={24} color="#4CAF50" />
              <View style={styles.locationText}>
                <Text style={styles.locationLabel}>Latitude: {currentLocation.latitude.toFixed(6)}</Text>
                <Text style={styles.locationLabel}>Longitude: {currentLocation.longitude.toFixed(6)}</Text>
              </View>
            </View>
          ) : (
            <Text style={styles.placeholderText}>Getting location...</Text>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Nearby Transport Stops</Text>
          {loading ? (
            <Text style={styles.placeholderText}>Searching nearby stops...</Text>
          ) : nearbyStops.length > 0 ? (
            nearbyStops.map((stop, index) => (
              <TouchableOpacity
                key={stop.id || index}
                style={styles.stopCard}
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  startNavigation(stop);
                }}
                onLongPress={() => speakStopDetails(stop)}
              >
                <View style={styles.stopIcon}>
                  <Ionicons
                    name={stop.type === "Bus" ? "bus" : "train"}
                    size={24}
                    color="#2196F3"
                  />
                </View>
                <View style={styles.stopInfo}>
                  <Text style={styles.stopName}>{stop.name}</Text>
                  <Text style={styles.stopType}>{stop.type}</Text>
                </View>
                <View style={styles.stopDistance}>
                  <Text style={styles.distanceText}>{stop.distance}m</Text>
                  <Ionicons name="chevron-forward" size={20} color="#B0B0B0" />
                </View>
              </TouchableOpacity>
            ))
          ) : (
            <Text style={styles.placeholderText}>No transport stops found nearby</Text>
          )}
        </View>
      </ScrollView>

      {currentSession && (
        <View style={styles.activeNavBanner}>
          <Ionicons name="navigate" size={20} color="#fff" />
          <Text style={styles.activeNavText}>Navigation Active</Text>
          <TouchableOpacity
            onPress={() => router.push("/camera")}
            style={styles.viewButton}
          >
            <Text style={styles.viewButtonText}>View</Text>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#121212",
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
  refreshButton: {
    padding: 8,
  },
  content: {
    flex: 1,
  },
  section: {
    padding: 20,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#fff",
    marginBottom: 16,
  },
  locationCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1E1E1E",
    padding: 16,
    borderRadius: 12,
    gap: 12,
  },
  locationText: {
    flex: 1,
  },
  locationLabel: {
    fontSize: 14,
    color: "#B0B0B0",
    marginBottom: 4,
  },
  stopCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1E1E1E",
    padding: 16,
    borderRadius: 12,
    marginBottom: 12,
  },
  stopIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#2196F3",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  stopInfo: {
    flex: 1,
  },
  stopName: {
    fontSize: 16,
    fontWeight: "600",
    color: "#fff",
    marginBottom: 4,
  },
  stopType: {
    fontSize: 14,
    color: "#B0B0B0",
  },
  stopDistance: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  distanceText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#2196F3",
  },
  placeholderText: {
    fontSize: 14,
    color: "#808080",
    textAlign: "center",
    paddingVertical: 32,
  },
  activeNavBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#4CAF50",
    padding: 16,
    gap: 12,
  },
  activeNavText: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: "#fff",
  },
  viewButton: {
    backgroundColor: "#fff",
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderRadius: 8,
  },
  viewButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#4CAF50",
  },
});
