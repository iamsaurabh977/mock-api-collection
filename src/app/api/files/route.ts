import { NextResponse } from 'next/server';
import { DatabaseFileStorage } from '@/lib/databaseFileStorage';
import { getAllFiles } from '@/lib/fileStorage';
import { FileDocument } from '@/types/database';

export async function GET() {
  try {
    let files: FileDocument[] = [];
    
    try {
      // Try database storage first
      files = await DatabaseFileStorage.getAllFiles();
    } catch (dbError) {
      console.log('Database storage unavailable, using file storage fallback');
      // Fallback to file-based storage
      const allFiles = await getAllFiles();
      files = allFiles.map(file => ({
        filename: file.filename,
        originalName: file.originalName,
        authType: file.authType,
        mimeType: file.mimeType,
        size: file.size,
        createdAt: file.createdAt,
        filePath: file.filePath,
        // Exclude sensitive data
      }));
    }

    return NextResponse.json({
      success: true,
      files: files.map(file => ({
        filename: file.filename,
        originalName: file.originalName,
        authType: file.authType,
        mimeType: file.mimeType,
        size: file.size,
        createdAt: file.createdAt,
        downloadUrl: `/api/download/${file.filename}`,
      })),
    });

  } catch (error) {
    console.error('Files list error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch files' },
      { status: 500 }
    );
  }
}
