
import React, { useState, useEffect, useCallback } from 'react';
import {
  savePhotoToDB,
  getAllPhotosFromDB,
  deletePhotoFromDB,
  saveSettingToDB,
  getSettingFromDB
} from './db';
import './App.css';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toBase64 = (buffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = '';

  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }

  return btoa(binary);
};

const fromBase64 = (value) => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
};

const deriveWrappingKey = async (pin, salt) => {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 310000,
      hash: 'SHA-256'
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
};

const encryptText = async (text, key) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(text)
  );

  return {
    iv: toBase64(iv),
    data: toBase64(encrypted)
  };
};

const decryptText = async (data, iv, key) => {
  const decrypted = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromBase64(iv)
    },
    key,
    fromBase64(data)
  );

  return decoder.decode(decrypted);
};

const createVault = async (pin) => {
  const rawVaultKey = crypto.getRandomValues(new Uint8Array(32));
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const wrappingKey = await deriveWrappingKey(pin, salt);

  const encryptedKey = await encryptText(
    toBase64(rawVaultKey),
    wrappingKey
  );

  const vaultKey = await crypto.subtle.importKey(
    'raw',
    rawVaultKey,
    'AES-GCM',
    false,
    ['encrypt', 'decrypt']
  );

  const metadata = {
    salt: toBase64(salt),
    wrappedKey: encryptedKey.data,
    wrappedKeyIv: encryptedKey.iv
  };

  await saveSettingToDB('vaultMeta', metadata);

  return { vaultKey, metadata };
};

const unlockVault = async (pin, metadata) => {
  const salt = fromBase64(metadata.salt);
  const wrappingKey = await deriveWrappingKey(pin, salt);

  const rawKeyText = await decryptText(
    metadata.wrappedKey,
    metadata.wrappedKeyIv,
    wrappingKey
  );

  const rawKey = fromBase64(rawKeyText);

  return crypto.subtle.importKey(
    'raw',
    rawKey,
    'AES-GCM',
    false,
    ['encrypt', 'decrypt']
  );
};

const changeVaultPin = async (vaultKey, newPin) => {
  const rawKey = await crypto.subtle.exportKey('raw', vaultKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const wrappingKey = await deriveWrappingKey(newPin, salt);

  const encryptedKey = await encryptText(
    toBase64(rawKey),
    wrappingKey
  );

  const metadata = {
    salt: toBase64(salt),
    wrappedKey: encryptedKey.data,
    wrappedKeyIv: encryptedKey.iv
  };

  await saveSettingToDB('vaultMeta', metadata);

  return metadata;
};

const readFileAsDataURL = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);

    reader.readAsDataURL(file);
  });
};

function App() {
  const [savedLoginPin, setSavedLoginPin] = useState(
    localStorage.getItem('locker_pin') || ''
  );

  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isVaultUnlocked, setIsVaultUnlocked] = useState(false);
  const [showVaultPinScreen, setShowVaultPinScreen] = useState(false);

  const [loginInput, setLoginInput] = useState('');
  const [vaultInput, setVaultInput] = useState('');
  const [error, setError] = useState('');

  const [vaultMetadata, setVaultMetadata] = useState(null);
  const [metadataLoaded, setMetadataLoaded] = useState(false);

  const [vaultKey, setVaultKey] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [selectedPhoto, setSelectedPhoto] = useState(null);

  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showVaultModal, setShowVaultModal] = useState(false);

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');

  const [loading, setLoading] = useState(false);

  // Load vault settings after login
  useEffect(() => {
    if (!isLoggedIn) return;

    let active = true;

    const loadMetadata = async () => {
      try {
        const metadata = await getSettingFromDB('vaultMeta');

        if (active) {
          setVaultMetadata(metadata);
          setMetadataLoaded(true);
        }
      } catch {
        if (active) {
          setError('Unable to load vault settings.');
          setMetadataLoaded(true);
        }
      }
    };

    loadMetadata();

    return () => {
      active = false;
    };
  }, [isLoggedIn]);

  // Automatically lock the vault after 60 seconds of inactivity
  useEffect(() => {
    if (!isVaultUnlocked) return;

    let timer;

    const resetTimer = () => {
      clearTimeout(timer);

      timer = setTimeout(() => {
        setIsVaultUnlocked(false);
        setVaultKey(null);
        setPhotos([]);
        setSelectedPhoto(null);
        setShowVaultPinScreen(false);
        setShowVaultModal(false);
        setShowLoginModal(false);
        setCurrentPin('');
        setNewPin('');
      }, 60000);
    };

    window.addEventListener('mousemove', resetTimer);
    window.addEventListener('keydown', resetTimer);
    window.addEventListener('click', resetTimer);

    resetTimer();

    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousemove', resetTimer);
      window.removeEventListener('keydown', resetTimer);
      window.removeEventListener('click', resetTimer);
    };
  }, [isVaultUnlocked]);

  // Load and encrypt existing photos
  const loadPhotos = useCallback(async (key) => {
    const stored = await getAllPhotosFromDB();
    const loadedPhotos = [];

    for (const photo of stored) {
      if (photo.encrypted) {
        const url = await decryptText(
          photo.data,
          photo.iv,
          key
        );

        loadedPhotos.push({ ...photo, url });
      } else if (photo.url) {
        const encrypted = await encryptText(photo.url, key);

        const updatedPhoto = {
          id: photo.id,
          name: photo.name,
          size: photo.size,
          date: photo.date,
          encrypted: true,
          data: encrypted.data,
          iv: encrypted.iv
        };

        await savePhotoToDB(updatedPhoto);
        loadedPhotos.push({ ...updatedPhoto, url: photo.url });
      }
    }

    setPhotos(loadedPhotos);
  }, []);

  // Login using the existing Login PIN
  const handleLogin = (e) => {
    e.preventDefault();
    setError('');

    if (loginInput.length < 4) {
      setError('Please enter a PIN containing at least 4 digits.');
      return;
    }

    if (!savedLoginPin) {
      localStorage.setItem('locker_pin', loginInput);
      setSavedLoginPin(loginInput);
      setIsLoggedIn(true);
      setLoginInput('');
    } else if (loginInput === savedLoginPin) {
      setIsLoggedIn(true);
      setLoginInput('');
    } else {
      setError('Incorrect Login PIN. Please try again.');
      setLoginInput('');
    }
  };

  // Create or unlock the private vault
  const handleVaultSubmit = async (e) => {
    e.preventDefault();

    if (vaultInput.length < 4) {
      setError('Please enter a PIN containing at least 4 digits.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      let key;

      if (!vaultMetadata) {
        const result = await createVault(vaultInput);
        key = result.vaultKey;
        setVaultMetadata(result.metadata);
      } else {
        key = await unlockVault(vaultInput, vaultMetadata);
      }

      await loadPhotos(key);

      setVaultKey(key);
      setIsVaultUnlocked(true);
      setShowVaultPinScreen(false);
      setVaultInput('');
    } catch {
      setError(
        vaultMetadata
          ? 'Incorrect Vault PIN. Please try again.'
          : 'Unable to create the vault. Please try again.'
      );
      setVaultInput('');
    } finally {
      setLoading(false);
    }
  };

  // Lock the private vault
  const handleVaultLock = () => {
    setIsVaultUnlocked(false);
    setVaultKey(null);
    setPhotos([]);
    setSelectedPhoto(null);
    setShowVaultPinScreen(false);
    setShowVaultModal(false);
    setError('');
  };

  // Log out of the application
  const handleLogout = () => {
    handleVaultLock();
    setIsLoggedIn(false);
    setMetadataLoaded(false);
    setVaultMetadata(null);
    setPhotos([]);
    setLoginInput('');
    setVaultInput('');
    setError('');
  };

  // Update Login PIN
  const handleUpdateLoginPin = (e) => {
    e.preventDefault();

    if (currentPin !== savedLoginPin) {
      setError('Current Login PIN is incorrect.');
      return;
    }

    if (newPin.length < 4) {
      setError('Please enter a new PIN containing at least 4 digits.');
      return;
    }

    localStorage.setItem('locker_pin', newPin);
    setSavedLoginPin(newPin);

    setCurrentPin('');
    setNewPin('');
    setError('');
    setShowLoginModal(false);

    alert('Login PIN updated successfully.');
  };

  // Update Vault PIN
  const handleUpdateVaultPin = async (e) => {
    e.preventDefault();

    if (newPin.length < 4) {
      setError('Please enter a new PIN containing at least 4 digits.');
      return;
    }

    if (!vaultKey) {
      setError('The vault is locked.');
      return;
    }

    try {
      const metadata = await changeVaultPin(vaultKey, newPin);

      setVaultMetadata(metadata);
      setCurrentPin('');
      setNewPin('');
      setError('');
      setShowVaultModal(false);

      alert('Vault PIN updated successfully.');
    } catch {
      setError('Unable to update the Vault PIN.');
    }
  };

  // Upload encrypted photos
  const handlePhotoUpload = async (e) => {
    const files = Array.from(e.target.files || []);

    if (!vaultKey) return;

    try {
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue;

        const url = await readFileAsDataURL(file);
        const encrypted = await encryptText(url, vaultKey);

        const newPhoto = {
          id: Date.now() + Math.random(),
          name: file.name,
          size: (file.size / (1024 * 1024)).toFixed(2) + ' MB',
          date: new Date().toLocaleDateString(),
          encrypted: true,
          data: encrypted.data,
          iv: encrypted.iv
        };

        await savePhotoToDB(newPhoto);
      }

      await loadPhotos(vaultKey);
    } catch {
      setError('Unable to upload one or more photos.');
    }

    e.target.value = '';
  };

  // Delete a photo
  const handleDelete = async (id) => {
    try {
      await deletePhotoFromDB(id);
      await loadPhotos(vaultKey);

      if (selectedPhoto?.id === id) {
        setSelectedPhoto(null);
      }
    } catch {
      setError('Unable to delete this photo.');
    }
  };

  // Download a photo
  const handleDownload = (photo) => {
    const link = document.createElement('a');
    link.href = photo.url;
    link.download = photo.name || 'vault-photo.png';
    link.click();
  };

  // LOGIN SCREEN
  if (!isLoggedIn) {
    return (
      <div className="lock-container">
        <div className="lock-card">
          <div className="lock-icon">🔑</div>

          <h2>
            {savedLoginPin ? 'Application Login' : 'Create Login PIN'}
          </h2>

          <p className="subtitle">
            {savedLoginPin
              ? 'Enter your Login PIN to continue.'
              : 'Create your Login PIN to access the application.'}
          </p>

          <form onSubmit={handleLogin}>
            <input
              type="password"
              inputMode="numeric"
              maxLength="6"
              placeholder="Enter Login PIN"
              value={loginInput}
              onChange={(e) =>
                setLoginInput(e.target.value.replace(/\D/g, ''))
              }
              className="pin-input"
              autoFocus
            />

            {error && <p className="error-msg">{error}</p>}

            <button type="submit" className="primary-btn">
              {savedLoginPin ? 'Login' : 'Create Login PIN'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // WAIT FOR VAULT SETTINGS
  if (!metadataLoaded) {
    return (
      <div className="lock-container">
        <div className="lock-card">
          <h2>Loading Application</h2>
          <p className="subtitle">Please wait...</p>
        </div>
      </div>
    );
  }

  // NORMAL HOME SCREEN
  if (!isVaultUnlocked && !showVaultPinScreen) {
    return (
      <div className="app-container">
        <header className="navbar">
          <div className="brand">
            <span>🛡️</span>
            <div>
              <h1>Private Vault</h1>
              <small>Welcome to your private space</small>
            </div>
          </div>

          <div className="nav-actions">
            <button
              onClick={() => {
                setError('');
                setCurrentPin('');
                setNewPin('');
                setShowLoginModal(true);
              }}
              className="secondary-btn"
            >
              Change Login PIN
            </button>

            <button onClick={handleLogout} className="lock-btn">
              Log Out
            </button>
          </div>
        </header>

        <main className="gallery-section">
          <div className="empty-state">
            <div className="lock-icon">🔒</div>
            <h2>Your Private Space</h2>
            <p>Your photos are protected inside the vault.</p>

            <button
              className="primary-btn"
              onClick={() => {
                setError('');
                setVaultInput('');
                setShowVaultPinScreen(true);
              }}
            >
              Open Private Vault
            </button>
          </div>
        </main>

        {showLoginModal && (
          <div
            className="modal-backdrop"
            onClick={() => setShowLoginModal(false)}
          >
            <div
              className="lock-card"
              onClick={(e) => e.stopPropagation()}
            >
              <h2>Change Login PIN</h2>

              <form onSubmit={handleUpdateLoginPin}>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength="6"
                  placeholder="Current Login PIN"
                  value={currentPin}
                  onChange={(e) =>
                    setCurrentPin(e.target.value.replace(/\D/g, ''))
                  }
                  className="pin-input"
                />

                <input
                  type="password"
                  inputMode="numeric"
                  maxLength="6"
                  placeholder="New Login PIN"
                  value={newPin}
                  onChange={(e) =>
                    setNewPin(e.target.value.replace(/\D/g, ''))
                  }
                  className="pin-input"
                />

                {error && <p className="error-msg">{error}</p>}

                <div className="modal-btns">
                  <button type="submit" className="primary-btn">
                    Update Login PIN
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowLoginModal(false);
                      setError('');
                    }}
                    className="secondary-btn"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // VAULT PIN SCREEN
  if (!isVaultUnlocked && showVaultPinScreen) {
    return (
      <div className="lock-container">
        <div className="lock-card">
          <div className="lock-icon">🔐</div>

          <h2>
            {vaultMetadata ? 'Vault Locked' : 'Create Vault PIN'}
          </h2>

          <p className="subtitle">
            {vaultMetadata
              ? 'Enter your Vault PIN to access your private photos.'
              : 'Create a separate PIN to protect your private photos.'}
          </p>

          <form onSubmit={handleVaultSubmit}>
            <input
              type="password"
              inputMode="numeric"
              maxLength="6"
              placeholder="Enter Vault PIN"
              value={vaultInput}
              onChange={(e) =>
                setVaultInput(e.target.value.replace(/\D/g, ''))
              }
              className="pin-input"
              autoFocus
            />

            {error && <p className="error-msg">{error}</p>}

            <button
              type="submit"
              className="primary-btn"
              disabled={loading}
            >
              {loading
                ? 'Please wait...'
                : vaultMetadata
                  ? 'Unlock Vault'
                  : 'Create Vault'}
            </button>
          </form>

          <button
            type="button"
            className="secondary-btn"
            onClick={() => {
              setShowVaultPinScreen(false);
              setVaultInput('');
              setError('');
            }}
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  // PRIVATE PHOTO GALLERY
  return (
    <div className="app-container">
      <header className="navbar">
        <div className="brand">
          <span>🛡️</span>
          <div>
            <h1>Private Vault</h1>
            <small>{photos.length} Photos • Encrypted Vault</small>
          </div>
        </div>

        <div className="nav-actions">
          <label className="upload-btn">
            + Add Photos
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={handlePhotoUpload}
              hidden
            />
          </label>

          <button
            onClick={() => {
              setError('');
              setCurrentPin('');
              setNewPin('');
              setShowLoginModal(true);
            }}
            className="secondary-btn"
          >
            Change Login PIN
          </button>

          <button
            onClick={() => {
              setError('');
              setCurrentPin('');
              setNewPin('');
              setShowVaultModal(true);
            }}
            className="secondary-btn"
          >
            Change Vault PIN
          </button>

          <button onClick={handleVaultLock} className="lock-btn">
            Lock Vault 🔒
          </button>

          <button onClick={handleLogout} className="lock-btn">
            Log Out
          </button>
        </div>
      </header>

      <main className="gallery-section">
        {error && <p className="error-msg">{error}</p>}

        {photos.length === 0 ? (
          <div className="empty-state">
            <p>Your vault is empty.</p>
            <span>
              Select "+ Add Photos" to store photos in your encrypted vault.
            </span>
          </div>
        ) : (
          <div className="photo-grid">
            {photos.map((photo) => (
              <div key={photo.id} className="photo-card">
                <img
                  src={photo.url}
                  alt={photo.name}
                  onClick={() => setSelectedPhoto(photo)}
                />

                <div className="photo-overlay">
                  <span>{photo.size}</span>

                  <div className="card-actions">
                    <button
                      onClick={() => handleDownload(photo)}
                      className="icon-btn download-icon"
                      title="Download"
                    >
                      ⬇️
                    </button>

                    <button
                      onClick={() => handleDelete(photo.id)}
                      className="icon-btn delete-icon"
                      title="Delete"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* PHOTO PREVIEW */}
      {selectedPhoto && (
        <div
          className="modal-backdrop"
          onClick={() => setSelectedPhoto(null)}
        >
          <div
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={selectedPhoto.url}
              alt={selectedPhoto.name}
            />

            <div className="modal-footer">
              <div>
                <p>{selectedPhoto.name}</p>
                <small>
                  {selectedPhoto.date} • {selectedPhoto.size}
                </small>
              </div>

              <div className="modal-btns">
                <button
                  onClick={() => handleDownload(selectedPhoto)}
                  className="primary-btn small-btn"
                >
                  Download
                </button>

                <button
                  onClick={() => setSelectedPhoto(null)}
                  className="close-btn"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CHANGE LOGIN PIN */}
      {showLoginModal && (
        <div
          className="modal-backdrop"
          onClick={() => setShowLoginModal(false)}
        >
          <div
            className="lock-card"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Change Login PIN</h2>

            <form onSubmit={handleUpdateLoginPin}>
              <input
                type="password"
                inputMode="numeric"
                maxLength="6"
                placeholder="Current Login PIN"
                value={currentPin}
                onChange={(e) =>
                  setCurrentPin(e.target.value.replace(/\D/g, ''))
                }
                className="pin-input"
              />

              <input
                type="password"
                inputMode="numeric"
                maxLength="6"
                placeholder="New Login PIN"
                value={newPin}
                onChange={(e) =>
                  setNewPin(e.target.value.replace(/\D/g, ''))
                }
                className="pin-input"
              />

              {error && <p className="error-msg">{error}</p>}

              <div className="modal-btns">
                <button type="submit" className="primary-btn">
                  Update Login PIN
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowLoginModal(false);
                    setError('');
                  }}
                  className="secondary-btn"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CHANGE VAULT PIN */}
      {showVaultModal && (
        <div
          className="modal-backdrop"
          onClick={() => setShowVaultModal(false)}
        >
          <div
            className="lock-card"
            onClick={(e) => e.stopPropagation()}
          >
            <h2>Change Vault PIN</h2>

            <p className="subtitle">
              Enter a new PIN for your encrypted photo vault.
            </p>

            <form onSubmit={handleUpdateVaultPin}>
              <input
                type="password"
                inputMode="numeric"
                maxLength="6"
                placeholder="New Vault PIN"
                value={newPin}
                onChange={(e) =>
                  setNewPin(e.target.value.replace(/\D/g, ''))
                }
                className="pin-input"
              />

              {error && <p className="error-msg">{error}</p>}

              <div className="modal-btns">
                <button type="submit" className="primary-btn">
                  Update Vault PIN
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowVaultModal(false);
                    setError('');
                  }}
                  className="secondary-btn"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
