import { Router } from "express";
import {deleteDeployment, getDeployment, listDeployments, ProjectController} from "./../controllers/deployment.controller.js"
import multer from "multer";
import path from "node:path"
import os from "node:os"
import { requireAuth } from "../middleware/deployment.auth.js";
import { UploadError } from "../error/App.error.js";

const router = Router()

const upload = multer({
  dest: process.env.UPLOAD_DIR || "uploads/",
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) =>
    file.originalname.toLowerCase().endsWith(".zip")
      ? cb(null, true)
      : cb(new UploadError("Only ZIP archives are accepted for deployment")),
});

router.use(requireAuth);          // put above all deployment routes

const uploadBothFields = upload.fields([
    { name: "project", maxCount: 1 },
    { name: "file", maxCount: 1 },
  ]);
router.post("/", uploadBothFields, ProjectController)
  router.get('/:id', getDeployment)
  router.get("/", listDeployments);
  router.delete("/:id", deleteDeployment);

export default router