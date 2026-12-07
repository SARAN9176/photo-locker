
import React, { useState, useEffect, useCallback } from 'react';
import {
  savePhotoToDB,
  getAllPhotosFromDB,
  deletePhotoFromDB,
  saveSettingToDB,
  getSettingFromDB
} from './db';
import './App.css';

// Secure PIN hashing
const hashPin = async (pin, saltText) => {
  const encoder = new TextEncoder();
  const salt = saltText
    ? Uint8Array.from(atob(saltText), c => c.charCodeAt(0))
    : crypto.getRandomValues(new Uint8Array(16));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: 310000,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );

  const hash = btoa(
    String.fromCharCode(...new Uint8Array(bits))
  );

  return {
    salt: btoa(String.fromCharCode(...salt)),
    hash
  };
};

const verifyPin = async (pin, saved) => {
  if (!saved?.salt || !saved?.hash) return false;

  const result = await hashPin(pin, saved.salt);
  return result.hash === saved.hash;
};

function App() {
  const [loginPin, setLoginPin] = useState(null);
  const [vaultPin, setVaultPin] = useState(null);

  const [screen, setScreen] = useState('setup');
  const [inputPin, setInputPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [error, setError] = useState('');

  const [photos, setPhotos] = useState([]);
  const [selectedPhoto, setSelectedPhoto] = useState(null);

  const [showChangeLogin, setShowChangeLogin] = useState(false);
  const [showChangeVault, setShowChangeVault] = useState(false);

  const [currentPin, setCurrentPin] = useState('');
  const [loading, setLoading] = useState(false);

  // Load saved PIN settings
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const login = await getSettingFromDB('loginPin');
        const vault = await getSettingFromDB('vaultPin');

        setLoginPin(login);
        setVaultPin(vault);
        setScreen(login ? 'login' : 'setup');
      } catch {
        setError('Unable to load settings.');
      }
    };

    loadSettings();
  }, []);

  // Clear photos from memory when leaving vault
  const lockVault = useCallback(() => {
    setPhotos([]);
    setSelectedPhoto(null);
    setScreen('home');
    setInputPin('');
    setError('');
  }, []);

  // Auto-lock after 60 seconds of inactivity
  useEffect(() => {
    if (screen !== 'gallery') return;

    let timer;

    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(lockVault, 60000);
    };

    window.addEventListener('mousemove', resetTimer);
    window.addEventListener('keydown', resetTimer);
    window.addEventListener('click', resetTimer);
    window.addEventListener('touchstart', resetTimer);

    resetTimer();

    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousemove', resetTimer);
      window.removeEventListener('keydown', resetTimer);
      window.removeEventListener('click', resetTimer);
      window.removeEventListener('touchstart', resetTimer);
    };
  }, [screen, lockVault]);

  // Create first Login PIN
  const handleCreateLogin = async (e) => {
    e.preventDefault();
    setError('');

    if (inputPin.length < 4) {
      setError('Please enter at least 4 digits.');
      return;
    }

    try {
      const hashed = await hashPin(inputPin);
      await saveSettingToDB('loginPin', hashed);

      setLoginPin(hashed);
      setInputPin('');
      setScreen('login');
    } catch {
      setError('Unable to create Login PIN.');
    }
  };

  // Application Login
  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');

    const valid = await verifyPin(inputPin, loginPin);

    if (valid) {
      setInputPin('');
      setScreen('home');
    } else {
      setError('Incorrect Login PIN. Please try again.');
      setInputPin('');
    }
  };

  // Create first Vault PIN or unlock existing Vault
  const handleVaultSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (inputPin.length < 4) {
      setError('Please enter at least 4 digits.');
      return;
    }

    setLoading(true);

    try {
      if (!vaultPin) {
        const hashed = await hashPin(inputPin);
        await saveSettingToDB('vaultPin', hashed);
        setVaultPin(hashed);
      } else {
        const valid = await verifyPin(inputPin, vaultPin);

        if (!valid) {
          setError('Incorrect Vault PIN. Please try again.');
          setInputPin('');
          setLoading(false);
          return;
        }
      }

      const storedPhotos = await getAllPhotosFromDB();
      setPhotos(storedPhotos);
      setInputPin('');
      setScreen('gallery');
    } catch {
      setError('Unable to open Vault. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Upload photos
  const handlePhotoUpload = async (e) => {
    const files = Array.from(e.target.files || []);

    try {
      for (const file of files) {
        if (!file.type.startsWith('image/')) continue;

        const url = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });

        const photo = {
          id: Date.now() + Math.random(),
          name: file.name,
          url,
          size: (file.size / (1024 * 1024)).toFixed(2) + ' MB',
          date: new Date().toLocaleDateString()
        };

        await savePhotoToDB(photo);
      }

      setPhotos(await getAllPhotosFromDB());
    } catch {
      setError('Unable to upload photos.');
    }

    e.target.value = '';
  };

  // Delete photo
  const handleDelete = async (id) => {
    try {
      await deletePhotoFromDB(id);
      setPhotos(await getAllPhotosFromDB());

      if (selectedPhoto?.id === id) {
        setSelectedPhoto(null);
      }
    } catch {
      setError('Unable to delete photo.');
    }
  };

  // Download photo
  const handleDownload = (photo) => {
    const link = document.createElement('a');
    link.href = photo.url;
    link.download = photo.name || 'vault-photo.png';
    link.click();
  };

  // Change PIN
  const handleChangePin = async (e, type) => {
    e.preventDefault();
    setError('');

    if (newPin.length < 4) {
      setError('New PIN must contain at least 4 digits.');
      return;
    }

    try {
      const hashed = await hashPin(newPin);

      if (type === 'login') {
        if (!await verifyPin(currentPin, loginPin)) {
          setError('Current Login PIN is incorrect.');
          return;
        }

        await saveSettingToDB('loginPin', hashed);
        setLoginPin(hashed);
        setShowChangeLogin(false);
      } else {
        if (!await verifyPin(currentPin, vaultPin)) {
          setError('Current Vault PIN is incorrect.');
          return;
        }

        await saveSettingToDB('vaultPin', hashed);
        setVaultPin(hashed);
        setShowChangeVault(false);
      }

      setCurrentPin('');
      setNewPin('');
      setError('');
      alert('PIN updated successfully.');
    } catch {
      setError('Unable to update PIN.');
    }
  };

  // Create Login Screen
  if (screen === 'setup') {
    return (
      <div className="lock-container">
        <div className="lock-card">
          <div className="lock-icon">🔑</div>
          <h2>Create Login PIN</h2>
          <p className="subtitle">
            Create your application Login PIN.
          </p>

          <form onSubmit={handleCreateLogin}>
            <input
              type="password"
              inputMode="numeric"
              maxLength="6"
              placeholder="Create Login PIN"
              value={inputPin}
              onChange={e => setInputPin(e.target.value.replace(/\D/g, ''))}
              className="pin-input"
              autoFocus
            />

            {error && <p className="error-msg">{error}</p>}

            <button className="primary-btn" type="submit">
              Create Login PIN
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Application Login Screen
  if (screen === 'login') {
    return (
      <div className="lock-container">
        <div className="lock-card">
          <div className="lock-icon">🔑</div>
          <h2>Application Login</h2>
          <p className="subtitle">
            Enter your Login PIN to continue.
          </p>

          <form onSubmit={handleLogin}>
            <input
              type="password"
              inputMode="numeric"
              maxLength="6"
              placeholder="Enter Login PIN"
              value={inputPin}
              onChange={e => setInputPin(e.target.value.replace(/\D/g, ''))}
              className="pin-input"
              autoFocus
            />

            {error && <p className="error-msg">{error}</p>}

            <button className="primary-btn" type="submit">
              Login
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Normal Home Screen - No Photos
  if (screen === 'home') {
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
              className="secondary-btn"
              onClick={() => {
                setCurrentPin('');
                setNewPin('');
                setError('');
                setShowChangeLogin(true);
              }}
            >
              Change Login PIN
            </button>

            <button
              className="lock-btn"
              onClick={() => {
                setScreen('login');
                setInputPin('');
              }}
            >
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
                setInputPin('');
                setError('');
                setScreen('vault');
              }}
            >
              Open Private Vault
            </button>
          </div>
        </main>

        {showChangeLogin && (
          <div className="modal-backdrop" onClick={() => setShowChangeLogin(false)}>
            <div className="lock-card" onClick={e => e.stopPropagation()}>
              <h2>Change Login PIN</h2>

              <form onSubmit={e => handleChangePin(e, 'login')}>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength="6"
                  placeholder="Current Login PIN"
                  value={currentPin}
                  onChange={e => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                  className="pin-input"
                />

                <input
                  type="password"
                  inputMode="numeric"
                  maxLength="6"
                  placeholder="New Login PIN"
                  value={newPin}
                  onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
                  className="pin-input"
                />

                {error && <p className="error-msg">{error}</p>}

                <button className="primary-btn" type="submit">
                  Update Login PIN
                </button>

                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setShowChangeLogin(false)}
                >
                  Cancel
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Vault PIN Screen
  if (screen === 'vault') {
    return (
      <div className="lock-container">
        <div className="lock-card">
          <div className="lock-icon">🔐</div>

          <h2>{vaultPin ? 'Vault Locked' : 'Create Vault PIN'}</h2>

          <p className="subtitle">
            {vaultPin
              ? 'Enter your separate Vault PIN.'
              : 'Create a separate PIN for your private photos.'}
          </p>

          <form onSubmit={handleVaultSubmit}>
            <input
              type="password"
              inputMode="numeric"
              maxLength="6"
              placeholder="Enter Vault PIN"
              value={inputPin}
              onChange={e => setInputPin(e.target.value.replace(/\D/g, ''))}
              className="pin-input"
              autoFocus
            />

            {error && <p className="error-msg">{error}</p>}

            <button className="primary-btn" type="submit" disabled={loading}>
              {loading
                ? 'Please wait...'
                : vaultPin
                  ? 'Unlock Vault'
                  : 'Create Vault PIN'}
            </button>
          </form>

          <button
            className="secondary-btn"
            onClick={() => {
              setScreen('home');
              setInputPin('');
              setError('');
            }}
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  // Private Photo Gallery
  return (
    <div className="app-container">
      <header className="navbar">
        <div className="brand">
          <span>🛡️</span>
          <div>
            <h1>Private Vault</h1>
            <small>{photos.length} Photos • Auto-lock ON</small>
          </div>
        </div>

        <div className="nav-actions">
          <label className="upload-btn">
            + Add Photos
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={handlePhotoUpload}
            />
          </label>

          <button
            className="secondary-btn"
            onClick={() => {
              setCurrentPin('');
              setNewPin('');
              setError('');
              setShowChangeVault(true);
            }}
          >
            Change Vault PIN
          </button>

          <button className="lock-btn" onClick={lockVault}>
            Lock Vault 🔒
          </button>
        </div>
      </header>

      <main className="gallery-section">
        {error && <p className="error-msg">{error}</p>}

        {photos.length === 0 ? (
          <div className="empty-state">
            <p>Your vault is empty.</p>
            <span>Click "+ Add Photos" to add photos.</span>
          </div>
        ) : (
          <div className="photo-grid">
            {photos.map(photo => (
              <div className="photo-card" key={photo.id}>
                <img
                  src={photo.url}
                  alt={photo.name}
                  onClick={() => setSelectedPhoto(photo)}
                />

                <div className="photo-overlay">
                  <span>{photo.size}</span>

                  <div className="card-actions">
                    <button
                      className="icon-btn download-icon"
                      onClick={() => handleDownload(photo)}
                      title="Download"
                    >
                      ⬇️
                    </button>

                    <button
                      className="icon-btn delete-icon"
                      onClick={() => handleDelete(photo.id)}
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

      {selectedPhoto && (
        <div className="modal-backdrop" onClick={() => setSelectedPhoto(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <img src={selectedPhoto.url} alt={selectedPhoto.name} />

            <div className="modal-footer">
              <div>
                <p>{selectedPhoto.name}</p>
                <small>{selectedPhoto.date} • {selectedPhoto.size}</small>
              </div>

              <div className="modal-btns">
                <button
                  className="primary-btn small-btn"
                  onClick={() => handleDownload(selectedPhoto)}
                >
                  Download
                </button>

                <button
                  className="close-btn"
                  onClick={() => setSelectedPhoto(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showChangeVault && (
        <div className="modal-backdrop" onClick={() => setShowChangeVault(false)}>
          <div className="lock-card" onClick={e => e.stopPropagation()}>
            <h2>Change Vault PIN</h2>

            <form onSubmit={e => handleChangePin(e, 'vault')}>
              <input
                type="password"
                inputMode="numeric"
                maxLength="6"
                placeholder="Current Vault PIN"
                value={currentPin}
                onChange={e => setCurrentPin(e.target.value.replace(/\D/g, ''))}
                className="pin-input"
              />

              <input
                type="password"
                inputMode="numeric"
                maxLength="6"
                placeholder="New Vault PIN"
                value={newPin}
                onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
                className="pin-input"
              />

              {error && <p className="error-msg">{error}</p>}

              <button className="primary-btn" type="submit">
                Update Vault PIN
              </button>

              <button
                type="button"
                className="secondary-btn"
                onClick={() => setShowChangeVault(false)}
              >
                Cancel
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
