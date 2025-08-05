import { getDatabase } from './mongodb';
import { FileDocument } from '@/types/database';
import { GridFSBucket, ObjectId } from 'mongodb';
import fs from 'fs/promises';
import path from 'path';

const MAX_INLINE_SIZE = 16 * 1024 * 1024; // 16MB limit for inline storage

export class DatabaseFileStorage {
  private static gridFSBucket: GridFSBucket | null = null;

  private static async getGridFSBucket(): Promise<GridFSBucket> {
    if (!this.gridFSBucket) {
      const db = await getDatabase();
      this.gridFSBucket = new GridFSBucket(db, { bucketName: 'fileUploads' });
    }
    return this.gridFSBucket;
  }

  static async saveFile(fileBuffer: Buffer, fileDocument: Omit<FileDocument, 'fileData' | 'gridfsId'>): Promise<string> {
    const db = await getDatabase();
    const filesCollection = db.collection<FileDocument>('files');

    if (fileBuffer.length <= MAX_INLINE_SIZE) {
      // Store small files directly in the document
      const docWithData: FileDocument = {
        ...fileDocument,
        fileData: fileBuffer,
      };
      
      const result = await filesCollection.insertOne(docWithData);
      return result.insertedId.toString();
    } else {
      // Store large files using GridFS
      const bucket = await this.getGridFSBucket();
      
      // Create a readable stream from buffer
      const { Readable } = require('stream');
      const stream = new Readable();
      stream.push(fileBuffer);
      stream.push(null);

      return new Promise((resolve, reject) => {
        const uploadStream = bucket.openUploadStream(fileDocument.filename, {
          metadata: {
            originalName: fileDocument.originalName,
            mimeType: fileDocument.mimeType,
            authType: fileDocument.authType,
            basicAuth: fileDocument.basicAuth,
            headerAuth: fileDocument.headerAuth,
            uploadedBy: fileDocument.uploadedBy,
          },
        });

        uploadStream.on('finish', async () => {
          try {
            // Save file metadata with GridFS reference
            const docWithGridFS: FileDocument = {
              ...fileDocument,
              gridfsId: uploadStream.id.toString(),
            };
            
            const result = await filesCollection.insertOne(docWithGridFS);
            resolve(result.insertedId.toString());
          } catch (error) {
            reject(error);
          }
        });

        uploadStream.on('error', reject);
        stream.pipe(uploadStream);
      });
    }
  }

  static async getFile(filename: string): Promise<{ fileDoc: FileDocument; fileBuffer: Buffer } | null> {
    const db = await getDatabase();
    const filesCollection = db.collection<FileDocument>('files');
    
    const fileDoc = await filesCollection.findOne({ filename });
    if (!fileDoc) {
      return null;
    }

    let fileBuffer: Buffer;

    if (fileDoc.fileData) {
      // File stored inline - handle BSON Binary properly
      if (fileDoc.fileData.constructor.name === 'Binary') {
        // MongoDB returns Binary objects for stored buffers
        fileBuffer = Buffer.from(fileDoc.fileData.buffer);
      } else {
        fileBuffer = fileDoc.fileData;
      }
    } else if (fileDoc.gridfsId) {
      // File stored in GridFS
      const bucket = await this.getGridFSBucket();
      
      fileBuffer = await new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        const downloadStream = bucket.openDownloadStream(new ObjectId(fileDoc.gridfsId));
        
        downloadStream.on('data', (chunk) => chunks.push(chunk));
        downloadStream.on('end', () => resolve(Buffer.concat(chunks)));
        downloadStream.on('error', reject);
      });
    } else {
      throw new Error('File data not found in database');
    }

    return { fileDoc, fileBuffer };
  }

  static async getAllFiles(): Promise<FileDocument[]> {
    const db = await getDatabase();
    const filesCollection = db.collection<FileDocument>('files');
    
    // Return files without the actual file data to avoid large responses
    return await filesCollection
      .find({})
      .project({
        filename: 1,
        originalName: 1,
        authType: 1,
        mimeType: 1,
        size: 1,
        createdAt: 1,
        // Exclude sensitive data and file content
        fileData: 0,
        gridfsId: 0,
        basicAuth: 0,
        headerAuth: 0,
        uploadedBy: 0,
      })
      .sort({ createdAt: -1 })
      .toArray() as FileDocument[];
  }

  static async deleteFile(filename: string): Promise<boolean> {
    const db = await getDatabase();
    const filesCollection = db.collection<FileDocument>('files');
    
    const fileDoc = await filesCollection.findOne({ filename });
    if (!fileDoc) {
      return false;
    }

    // If file is stored in GridFS, delete from GridFS too
    if (fileDoc.gridfsId) {
      const bucket = await this.getGridFSBucket();
      await bucket.delete(new ObjectId(fileDoc.gridfsId));
    }

    // Delete the file document
    const result = await filesCollection.deleteOne({ filename });
    return result.deletedCount > 0;
  }
}

// Filesystem fallback functions for when database is unavailable
export async function saveFileMetadata(fileDocument: FileDocument): Promise<string> {
  const metadataDir = path.join(process.cwd(), 'file-metadata');
  
  // Ensure metadata directory exists
  try {
    await fs.access(metadataDir);
  } catch {
    await fs.mkdir(metadataDir, { recursive: true });
  }
  
  const fileId = Date.now().toString();
  const metadataPath = path.join(metadataDir, `${fileId}.json`);
  
  await fs.writeFile(metadataPath, JSON.stringify(fileDocument, null, 2));
  return fileId;
}
