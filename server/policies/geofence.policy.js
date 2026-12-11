/**
 * Phase 4: GPS Geofencing & Attendance Verification Policy
 * Circular geofence evaluation with accuracy tolerance and offline-safety rules.
 * Never trusts client-side geofence calculations and never classifies poor GPS accuracy as misconduct.
 */

const EARTH_RADIUS_M = 6371000;

function toRad(deg) {
    return (deg * Math.PI) / 180;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(EARTH_RADIUS_M * c * 10) / 10;
}

function validateCoordinates(latitude, longitude, accuracy_m = null) {
    if (latitude === undefined || latitude === null || longitude === undefined || longitude === null || latitude === '' || longitude === '') {
        return { valid: false, missing: true, error: 'GPS coordinates unavailable' };
    }
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        return { valid: false, missing: false, error: 'Invalid GPS coordinates: latitude must be [-90,90] and longitude [-180,180]' };
    }
    let acc = null;
    if (accuracy_m !== undefined && accuracy_m !== null && accuracy_m !== '') {
        acc = Number(accuracy_m);
        if (!Number.isFinite(acc) || acc < 0 || acc > 100000) {
            return { valid: false, missing: false, error: 'Invalid GPS accuracy value' };
        }
    }
    return { valid: true, lat, lng, accuracy: acc };
}

function evaluateAttendanceGeofence({
    zone = null,
    latitude = null,
    longitude = null,
    accuracy_m = null,
    maxAccuracyToleranceM = 200,
    defaultRadiusM = 150,
    isOfflineSync = false
} = {}) {
    const coordCheck = validateCoordinates(latitude, longitude, accuracy_m);
    if (!coordCheck.valid) {
        if (coordCheck.missing) {
            return {
                outcome: 'PENDING_REVIEW',
                reason: isOfflineSync
                    ? 'Offline event recorded without GPS coordinates; manual review required'
                    : 'GPS coordinates unavailable; manual review required',
                distance_m: null
            };
        }
        return {
            outcome: 'REJECTED',
            reason: coordCheck.error,
            distance_m: null
        };
    }

    if (!zone || zone.latitude === null || zone.latitude === undefined || zone.longitude === null || zone.longitude === undefined) {
        return {
            outcome: 'PENDING_REVIEW',
            reason: 'Assigned location does not have geofence coordinates configured',
            distance_m: null
        };
    }

    const distance_m = haversineMeters(coordCheck.lat, coordCheck.lng, Number(zone.latitude), Number(zone.longitude));
    const radius = Number(zone.geofence_radius_m) > 0 ? Number(zone.geofence_radius_m) : Number(defaultRadiusM || 150);

    if (coordCheck.accuracy !== null && coordCheck.accuracy > maxAccuracyToleranceM) {
        return {
            outcome: 'PENDING_REVIEW',
            reason: `Low GPS accuracy (${Math.round(coordCheck.accuracy)}m > ${maxAccuracyToleranceM}m tolerance); flagged for review`,
            distance_m
        };
    }

    if (isOfflineSync) {
        return {
            outcome: 'PENDING_REVIEW',
            reason: distance_m <= radius
                ? 'Offline-recorded event within geofence; requires review before verification'
                : `Offline-recorded event outside geofence (${distance_m}m > ${radius}m); requires review`,
            distance_m
        };
    }

    if (distance_m <= radius) {
        return {
            outcome: 'VERIFIED',
            reason: `Within geofence (${distance_m}m <= ${radius}m)`,
            distance_m
        };
    }

    const accuracyBuffer = coordCheck.accuracy !== null ? Math.min(coordCheck.accuracy, 50) : 0;
    if (distance_m <= radius + accuracyBuffer) {
        return {
            outcome: 'PENDING_REVIEW',
            reason: `Near geofence boundary (${distance_m}m vs ${radius}m radius with ${Math.round(accuracyBuffer)}m accuracy margin)`,
            distance_m
        };
    }

    return {
        outcome: 'REJECTED',
        reason: `Outside location geofence (${distance_m}m > ${radius}m)`,
        distance_m
    };
}

module.exports = {
    haversineMeters,
    validateCoordinates,
    evaluateAttendanceGeofence
};
