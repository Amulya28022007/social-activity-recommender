import mongoose from 'mongoose';

const { Schema } = mongoose;
const base = { timestamps: true, minimize: false, strict: true };

const userSchema = new Schema({
  id: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, select: false },
  role: { type: String, enum: ['user', 'organizer'], default: 'user' },
  emailVerified: { type: Boolean, default: false },
  emailVerifiedAt: Date,
  ageGroup: { type: String, default: '' },
  availability: { type: String, enum: ['', 'Weekdays', 'Weekends', 'Both'], default: '' },
  interests: { type: [String], default: [] },
  preferredDistanceKm: { type: Number, enum: [2, 5, 10, 15, 25, 50], default: 25 },
  location: { type: Schema.Types.Mixed, default: null },
  authVersion: { type: Number, default: 0 },
  passwordUpdatedAt: Date,
  otpState: { type: Schema.Types.Mixed, select: false },
  passwordResetOtp: { type: Schema.Types.Mixed, select: false },
  activityRegistrationOtp: { type: Schema.Types.Mixed, select: false },
  createdAt: { type: Date, default: Date.now },
}, base);
userSchema.index({ email: 1 }, { unique: true });

const activitySchema = new Schema({
  id: { type: String, required: true, unique: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, required: true, maxlength: 3000 },
  imageUrl: { type: String, maxlength: 2000, default: '' },
  category: { type: String, required: true, enum: ['Sports', 'Music', 'Workshops', 'Food', 'Hangout', 'Adventure', 'Technology', 'Art'] },
  venue: { type: String, required: true, trim: true, maxlength: 160 },
  address: { type: String, required: true, trim: true, maxlength: 300 },
  latitude: { type: Number, min: -90, max: 90, default: null },
  longitude: { type: Number, min: -180, max: 180, default: null },
  coordinatesApproximate: { type: Boolean, default: false },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  timeZone: { type: String, default: 'Asia/Kolkata' },
  organizerId: { type: String, required: true, index: true },
  organizerName: { type: String, required: true },
  capacity: { type: Number, min: 1, max: 5000, default: 20 },
  participantCount: { type: Number, min: 0, default: 0 },
  status: { type: String, enum: ['draft', 'published', 'cancelled', 'completed', 'deleted'], default: 'published', index: true },
  sample: { type: Boolean, default: false },
}, base);
activitySchema.index({ startsAt: 1, status: 1 });

const registrationSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true },
  activityId: { type: String, required: true },
  status: { type: String, enum: ['registered', 'cancelled', 'attended'], default: 'registered' },
  attendee: { type: Schema.Types.Mixed, default: null },
  registeredAt: { type: Date, default: Date.now },
  cancelledAt: Date,
}, base);
registrationSchema.index({ userId: 1, activityId: 1 }, { unique: true });

const interactionSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true },
  activityId: { type: String, required: true },
  type: { type: String, enum: ['like', 'skip', 'registered', 'attend', 'feedback'], required: true },
  rating: { type: Number, min: 1, max: 5 },
  comment: { type: String, maxlength: 1000 },
  createdAt: { type: Date, default: Date.now },
}, base);
interactionSchema.index({ userId: 1, activityId: 1, type: 1 }, { unique: true });

const searchSchema = new Schema({ id: { type: String, required: true, unique: true }, userId: { type: String, index: true }, query: String, createdAt: Date }, base);
const emailEventSchema = new Schema({ key: { type: String, required: true, unique: true }, status: String, attemptedAt: Date, sentAt: Date, failedAt: Date, error: String }, base);
const notificationSchema = new Schema({ key: { type: String, required: true, unique: true } }, base);
const revokedTokenSchema = new Schema({ jti: { type: String, required: true, unique: true }, expiresAt: Date }, base);

export const models = {
  User: mongoose.models.NearbyUser || mongoose.model('NearbyUser', userSchema),
  Activity: mongoose.models.NearbyActivity || mongoose.model('NearbyActivity', activitySchema),
  ActivityRegistration: mongoose.models.NearbyActivityRegistration || mongoose.model('NearbyActivityRegistration', registrationSchema),
  ActivityInteraction: mongoose.models.NearbyActivityInteraction || mongoose.model('NearbyActivityInteraction', interactionSchema),
  SearchHistory: mongoose.models.NearbySearchHistory || mongoose.model('NearbySearchHistory', searchSchema),
  EmailEvent: mongoose.models.NearbyEmailEvent || mongoose.model('NearbyEmailEvent', emailEventSchema),
  SentNotification: mongoose.models.NearbySentNotification || mongoose.model('NearbySentNotification', notificationSchema),
  RevokedToken: mongoose.models.NearbyRevokedToken || mongoose.model('NearbyRevokedToken', revokedTokenSchema),
};
