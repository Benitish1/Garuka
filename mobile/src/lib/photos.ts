import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

export interface LocalPhoto {
  uri: string;       // compressed full photo, about 1024 px (NFR-3: under 300 KB)
  thumbUri: string;  // thumbnail, about 320 px (NFR-5)
  remoteId?: string; // set once uploaded
}

const FULL_SIZE = 1024;
const THUMB_SIZE = 320;

function photoDir(): Directory {
  const dir = new Directory(Paths.document, 'photos');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

async function resizeTo(uri: string, w: number, h: number, max: number, compress: number): Promise<string> {
  const ctx = ImageManipulator.manipulate(uri);
  if (Math.max(w, h) > max) ctx.resize(w >= h ? { width: max, height: null } : { width: null, height: max });
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ format: SaveFormat.JPEG, compress });
  return out.uri;
}

/** Compress on the device, then keep the files in app storage so they survive until uploaded. */
async function prepare(asset: ImagePicker.ImagePickerAsset): Promise<LocalPhoto> {
  const dir = photoDir();
  const full = new File(await resizeTo(asset.uri, asset.width, asset.height, FULL_SIZE, 0.6));
  const thumb = new File(await resizeTo(asset.uri, asset.width, asset.height, THUMB_SIZE, 0.6));
  full.moveSync(dir);
  thumb.moveSync(dir);
  return { uri: full.uri, thumbUri: thumb.uri };
}

/** Returns null if the user cancelled or refused permission. */
export async function takePhoto(): Promise<LocalPhoto | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return null;
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
  return r.canceled ? null : prepare(r.assets[0]);
}

export async function pickPhoto(): Promise<LocalPhoto | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  return r.canceled ? null : prepare(r.assets[0]);
}

export function deleteLocalPhoto(p: LocalPhoto) {
  for (const uri of [p.uri, p.thumbUri]) {
    try {
      const f = new File(uri);
      if (f.exists) f.delete();
    } catch {
      // Already gone.
    }
  }
}
