import { NextRequest, NextResponse } from 'next/server';
import { DatabaseFileStorage } from '@/lib/databaseFileStorage';
import { getFileMetadata } from '@/lib/fileStorage';
import { FileDocument } from '@/types/database';
import { createReadStream, existsSync } from 'fs';
import path from 'path';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ filename: string }> }
) {
  try {
    const { filename } = await params;
    
    // Try to get file from database first
    let fileDoc: FileDocument | null = null;
    let fileBuffer: Buffer | null = null;
    
    try {
      // Try database storage first
      const result = await DatabaseFileStorage.getFile(filename);
      if (result) {
        fileDoc = result.fileDoc;
        fileBuffer = result.fileBuffer;
      }
    } catch (dbError) {
      console.log('Database storage unavailable, trying file storage fallback');
      
      // Fallback to file-based storage
      try {
        fileDoc = await getFileMetadata(filename);
      } catch (fileError) {
        console.log('File storage also unavailable');
      }
    }

    if (!fileDoc) {
      return NextResponse.json({ error: 'File not found' }, { status: 404 });
    }

    // Check authentication based on authType
    if (fileDoc.authType === 'basic') {
      // Handle Basic Auth specially to trigger browser popup
      if (!fileDoc.basicAuth) {
        return NextResponse.json({ error: 'Basic auth not configured for this file' }, { status: 500 });
      }

      const authHeader = request.headers.get('authorization');
      if (!authHeader || !authHeader.startsWith('Basic ')) {
        return new NextResponse('Basic authentication required', {
          status: 401,
          headers: {
            'WWW-Authenticate': 'Basic realm="File Download"',
            'Content-Type': 'text/plain',
          },
        });
      }

      try {
        // Decode Basic auth
        const base64Credentials = authHeader.split(' ')[1];
        const credentials = Buffer.from(base64Credentials, 'base64').toString('ascii');
        const [username, password] = credentials.split(':');

        if (username !== fileDoc.basicAuth.username || password !== fileDoc.basicAuth.password) {
          return new NextResponse('Invalid credentials', {
            status: 401,
            headers: {
              'WWW-Authenticate': 'Basic realm="File Download"',
              'Content-Type': 'text/plain',
            },
          });
        }
      } catch (error) {
        return new NextResponse('Invalid authorization header format', {
          status: 400,
          headers: {
            'WWW-Authenticate': 'Basic realm="File Download"',
            'Content-Type': 'text/plain',
          },
        });
      }
    } else {
      // Handle other auth types
      const authResult = await checkAuthentication(request, fileDoc);
      if (!authResult.authorized) {
        return NextResponse.json(
          { error: authResult.message },
          { status: authResult.status }
        );
      }
    }

    // If we have file buffer from database, return it
    if (fileBuffer) {
      const headers = new Headers();
      headers.set('Content-Type', fileDoc.mimeType || 'application/octet-stream');
      headers.set('Content-Disposition', `attachment; filename="${fileDoc.originalName}"`);
      headers.set('Content-Length', fileBuffer.length.toString());
      
      return new NextResponse(fileBuffer, {
        headers,
      });
    }

    // Fallback to filesystem if file path exists
    if (fileDoc.filePath) {
      const filePath = path.join(process.cwd(), fileDoc.filePath);
      if (!existsSync(filePath)) {
        return NextResponse.json(
          { error: 'File not found on disk' },
          { status: 404 }
        );
      }

      // Stream the file from filesystem
      const fileStream = createReadStream(filePath);
      const readableStream = new ReadableStream({
        start(controller) {
          fileStream.on('data', (chunk) => {
            controller.enqueue(chunk);
          });
          fileStream.on('end', () => {
            controller.close();
          });
          fileStream.on('error', (error) => {
            controller.error(error);
          });
        },
      });

      const headers = new Headers();
      headers.set('Content-Type', fileDoc.mimeType || 'application/octet-stream');
      headers.set('Content-Disposition', `attachment; filename="${fileDoc.originalName}"`);
      headers.set('Content-Length', fileDoc.size.toString());

      return new NextResponse(readableStream, {
        headers,
      });
    }

    return NextResponse.json(
      { error: 'File data not available' },
      { status: 404 }
    );

  } catch (error) {
    console.error('Download error:', error);
    return NextResponse.json(
      { error: 'Failed to download file' },
      { status: 500 }
    );
  }
}

async function checkAuthentication(
  request: NextRequest,
  fileDoc: FileDocument
): Promise<{ authorized: boolean; message?: string; status?: number }> {
  switch (fileDoc.authType) {
    case 'public':
      return { authorized: true };

    case 'header':
      if (!fileDoc.headerAuth) {
        return {
          authorized: false,
          message: 'Header auth not configured for this file',
          status: 500,
        };
      }

      // Check both HTTP header and query parameter
      let providedValue = request.headers.get(fileDoc.headerAuth.key.toLowerCase());
      
      // If not found in headers, check query parameters
      if (!providedValue) {
        providedValue = request.nextUrl.searchParams.get(fileDoc.headerAuth.key.toLowerCase());
      }
      
      if (!providedValue) {
        return {
          authorized: false,
          message: `Header '${fileDoc.headerAuth.key}' required for this file (can be provided as header or query parameter)`,
          status: 401,
        };
      }

      if (providedValue !== fileDoc.headerAuth.value) {
        return {
          authorized: false,
          message: 'Invalid header/parameter value',
          status: 403,
        };
      }

      return { authorized: true };

    default:
      return {
        authorized: false,
        message: 'Unknown authentication type',
        status: 500,
      };
  }
}
