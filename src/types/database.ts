export interface FileDocument {
  filename: string;
  originalName: string;
  authType: 'public' | 'basic' | 'header';
  mimeType: string;
  size: number;
  createdAt: Date;
  uploadedBy?: string;
  
  // Authentication configurations
  basicAuth?: {
    username: string;
    password: string;
  };
  
  headerAuth?: {
    key: string;
    value: string;
  };

  // Database storage options
  fileData?: Buffer; // For files ≤16MB stored inline
  gridfsId?: string; // For files >16MB stored in GridFS
  
  // Filesystem storage fallback
  filePath?: string; // For backward compatibility with filesystem storage
}

export interface User {
  _id?: string;
  username: string;
  email: string;
  password: string;
  createdAt: Date;
}
