const Issue = require('../../shared/models/Issue');
const User = require('../../shared/models/User');
const Notification = require('../../shared/models/Notification');
const { changeStatus } = require('../../shared/services/statusWorkflow');
const { createNotification } = require('./notificationController');
const cloudinary = require('../config/cloudinary');

const fs = require('fs');
const path = require('path');

const saveUploadedFile = async (file) => {
  if (!file || !file.buffer) return null;

  // 1. Try Cloudinary if available
  try {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_NAME;
    if (process.env.CLOUDINARY_API_KEY && cloudName && cloudName !== 'Root') {
      const url = await new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          { folder: 'civics-issues' },
          (error, result) => {
            if (error) reject(error);
            else resolve(result.secure_url);
          }
        );
        uploadStream.end(file.buffer);
      });
      if (url) return url;
    }
  } catch (cloudErr) {
    console.warn('Cloudinary upload warning, using local storage fallback:', cloudErr.message);
  }

  // 2. Local disk fallback
  try {
    const uploadDir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    const ext = path.extname(file.originalname || '') || '.jpg';
    const fileName = `issue-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
    fs.writeFileSync(path.join(uploadDir, fileName), file.buffer);
    return `/uploads/${fileName}`;
  } catch (localErr) {
    console.error('Local file save error:', localErr.message);
    return null;
  }
};

const { verifyLegitimacy, autoDispatchIssue } = require('../utils/autoTriage');

const respondWithIssue = (res, issue, status, aiInspection = null) => {
  const officer = issue.assignedTo && issue.assignedTo.name
    ? issue.assignedTo
    : null;

  return res.status(status).json({
    message: 'Issue reported successfully',
    issue,
    duplicateCandidate: issue.duplicateCandidate,
    autoDispatched: Boolean(issue.assignedTo),
    aiInspection,
    assignedOfficer: officer
      ? {
          id: officer._id,
          name: officer.name,
          email: officer.email
        }
      : null
  });
};

const createIssue = async (req, res, next) => {
  try {
    const { category, description, latitude, longitude, address, clientId } = req.body;

    if (clientId) {
      const existingIssue = await Issue.findOne({
        clientId,
        reporter: req.user.id
      })
        .populate('reporter', 'name email')
        .populate('assignedTo', 'name email');

      if (existingIssue) {
        return respondWithIssue(res, existingIssue, 200);
      }
    }

    // 1. Automated Legitimacy Check (Coordinates, Duplicate Detection, Dynamic Priority & Gemini Vision)
    const triage = await verifyLegitimacy({
      category,
      description,
      latitude,
      longitude,
      file: req.file
    });

    if (!triage.isLegit) {
      return res.status(400).json({
        message: triage.errors.join('; '),
        errors: triage.errors,
        aiInspection: triage.aiInspection || null
      });
    }

    const imageUrl = await saveUploadedFile(req.file);

    const trackingId = `ISSUE-${Math.random().toString(36).substr(2, 5).toUpperCase()}-${Math.random().toString(36).substr(2, 5).toUpperCase()}`;

    const issue = new Issue({
      category,
      description: description.trim(),
      image: imageUrl,
      location: {
        type: 'Point',
        coordinates: triage.coordinates
      },
      address: address || 'Indore, Madhya Pradesh',
      reporter: req.user.id,
      status: 'Submitted',
      priorityScore: triage.priorityScore,
      priority: triage.priority,
      duplicateCandidate: triage.duplicateCandidate,
      duplicateOf: triage.duplicateOf || undefined,
      trackingId,
      clientId: clientId || undefined
    });

    try {
      await issue.save();
    } catch (err) {
      if (err.code === 11000 && clientId) {
        const existingIssue = await Issue.findOne({
          clientId,
          reporter: req.user.id
        })
          .populate('reporter', 'name email')
          .populate('assignedTo', 'name email');

        if (existingIssue) {
          return respondWithIssue(res, existingIssue, 200);
        }
      }
      throw err;
    }

    // 2. Automated Dispatch to Field Officer (Workload Balancing, Zero Manual Admin Work)
    await autoDispatchIssue(issue, req.user.id, triage.aiInspection);

    await issue.save();
    await issue.populate('reporter', 'name email');
    if (issue.assignedTo) {
      await issue.populate('assignedTo', 'name email');
    }

    return respondWithIssue(res, issue, 201, triage.aiInspection || null);
  } catch (err) {
    next(err);
  }
};

const getMyIssues = async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.max(1, Math.min(100, Number.parseInt(req.query.limit, 10) || 20));
    const filter = { reporter: req.user.id };
    if (req.query.status) filter.status = req.query.status;

    const [issues, count] = await Promise.all([
      Issue.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('assignedTo', 'name')
        .populate('statusHistory.changedBy', 'name'),
      Issue.countDocuments(filter)
    ]);

    res.json({
      issues,
      page,
      totalPages: Math.ceil(count / limit),
      count
    });
  } catch (err) {
    next(err);
  }
};

const getNearbyIssues = async (req, res, next) => {
  try {
    const latitude = req.query.latitude ?? req.query.lat;
    const longitude = req.query.longitude ?? req.query.lng;
    const radius = Number.parseInt(req.query.radius, 10) || 5000;
    const lat = Number.parseFloat(latitude);
    const lng = Number.parseFloat(longitude);

    if (latitude === undefined || longitude === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ message: 'lat and lng are required' });
    }

    const filter = {
      location: {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [lng, lat]
          },
          $maxDistance: radius
        }
      }
    };
    if (req.query.category) filter.category = req.query.category;

    const issues = await Issue.find(filter)
      .sort({ createdAt: -1 })
      .populate('reporter', 'name')
      .populate('assignedTo', 'name');

    res.json({ issues });
  } catch (err) {
    next(err);
  }
};

const getIssueById = async (req, res, next) => {
  try {
    const issue = await Issue.findById(req.params.id)
      .populate('reporter', 'name email')
      .populate('assignedTo', 'name')
      .populate('statusHistory.changedBy', 'name');

    if (!issue) return res.status(404).json({ message: 'Issue not found' });

    const reporterId = issue.reporter?._id?.toString() || issue.reporter?.toString();
    const assignedOfficerId = issue.assignedTo?._id?.toString() || issue.assignedTo?.toString();
    const isReporter = reporterId === req.user.id;
    const isAssignedOfficer = req.user.role === 'officer' && assignedOfficerId === req.user.id;
    const isAdmin = req.user.role === 'admin';
    if (!isReporter && !isAssignedOfficer && !isAdmin) {
      return res.status(403).json({ message: 'Access denied' });
    }

    res.json({ issue });
  } catch (err) {
    next(err);
  }
};

const getAssignedIssues = async (req, res, next) => {
  try {
    const { status } = req.query;
    const filter = { assignedTo: req.user.id };
    if (status) filter.status = status;

    const issues = await Issue.find(filter)
      .sort({ priorityScore: -1, createdAt: 1 })
      .populate('reporter', 'name email')
      .populate('statusHistory.changedBy', 'name');

    res.json({ issues });
  } catch (err) {
    next(err);
  }
};

const updateProgress = async (req, res, next) => {
  try {
    const { status, remark } = req.body;

    if (!['In Progress', 'Resolved'].includes(status)) {
      return res.status(400).json({ message: 'status must be In Progress or Resolved' });
    }

    const issue = await Issue.findById(req.params.id);
    if (!issue) return res.status(404).json({ message: 'Issue not found' });

    if (!issue.assignedTo || issue.assignedTo.toString() !== req.user.id) {
      return res.status(403).json({ message: 'You are not assigned to this issue' });
    }

    if (req.file) {
      const proofImage = await saveUploadedFile(req.file);
      if (!proofImage) {
        return res.status(500).json({ message: 'Unable to save resolution proof image' });
      }
      issue.resolutionImages.push(proofImage);
    }

    const actor = { _id: req.user.id, id: req.user.id };
    await changeStatus(issue, status, actor, remark || '');

    await issue.populate('reporter', 'name');
    const statusChange = `Status changed to ${status}`;
    await createNotification(issue.reporter._id, {
      sender: req.user.id,
      issue: issue._id,
      type: 'status_update',
      title: 'Issue Status Updated',
      message: `${statusChange}: ${issue.category}`,
    });

    res.json({ issue });
  } catch (err) {
    if (err.message && err.message.startsWith('Invalid transition')) {
      return res.status(422).json({ message: err.message });
    }
    next(err);
  }
};

const confirmIssue = async (req, res, next) => {
  try {
    const { confirmed, rating, feedback } = req.body;
    if (confirmed === undefined) return res.status(400).json({ message: 'confirmed field is required' });

    const issue = await Issue.findById(req.params.id);
    if (!issue) return res.status(404).json({ message: 'Issue not found' });

    if (!issue.reporter || issue.reporter.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Only the reporter can confirm resolution' });
    }

    if (issue.status !== 'Resolved') {
      return res.status(422).json({ message: 'Issue must be Resolved before confirmation' });
    }

    if (!confirmed) {
      const actor = { _id: req.user.id, id: req.user.id };
      await changeStatus(issue, 'In Progress', actor, 'Citizen re-opened issue');

      if (issue.assignedTo) {
        await createNotification(issue.assignedTo, {
          sender: req.user.id,
          issue: issue._id,
          type: 'status_update',
          title: 'Issue Reopened',
          message: `Issue reopened by reporter: ${issue.category}`,
        });
      }
    } else {
      issue.citizenConfirmed = true;
      if (rating) issue.rating = rating;
      if (feedback) issue.feedback = feedback;
      await issue.save();
    }

    res.json({ issue });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  createIssue,
  getMyIssues,
  getNearbyIssues,
  getIssueById,
  getAssignedIssues,
  updateProgress,
  confirmIssue,
};