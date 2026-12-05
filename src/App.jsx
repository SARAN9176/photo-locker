import React, { useState, useEffect, useCallback } from 'react';
import { savePhotoToDB, getAllPhotosFromDB, deletePhotoFromDB } from './db';
import './App.css';

const ALBUMS = ['All', 'Personal', 'Documents', 'Favorites'];

function App() {
  const [savedPin, setSavedPin] = useState(localStorage.getItem('locker_pin') || '');
  const [decoyPin, setDecoyPin] = useState(localStorage.getItem('decoy_pin') || '');
  const [pinInput, setPinInput] = useState('');
  
  // authMode: 'locked' | 'real' | 'decoy'
  const [authMode, setAuthMode] = useState('locked');
  const [error, setError] = useState('');

  const [photos, setPhotos] = useState([]);
  const [activeAlbum, setActiveAlbum] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPhoto, setSelectedPhoto] = useState(null);

  // Settings Modal States
  const [showSettings, setShowSettings] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [newDecoyPin, setNewDecoyPin] = useState('');

  // Load real photos only if authMode === 'real'
  const loadPhotos = useCallback(async () => {
    if (authMode === 'real') {
      const stored = await getAllPhotosFromDB();
      setPhotos(stored);
    } else if (authMode === 'decoy') {
      setPhotos([]); // Decoy mode shows an empty vault
    }
  }, [authMode]);

  useEffect(() => {
    if (authMode !== 'locked') {
      loadPhotos();
    }
  }, [authMode, loadPhotos]);

  // Auto-Lock after 60 seconds
  useEffect(() => {
    if (authMode === 'locked') return;

    let timer;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setAuthMode('locked');
        setSelectedPhoto(null);
        setShowSettings(false);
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
  }, [authMode]);

  // Unlock Handler
  const handlePinSubmit = (e) => {
    e.preventDefault();
    if (pinInput.length < 4) {
      setError('Please enter at least 4 digits.');
      return;
    }

    if (!savedPin) {
      localStorage.setItem('locker_pin', pinInput);
      setSavedPin(pinInput);
      setAuthMode('real');
      setPinInput('');
      setError('');
    } else if (pinInput === savedPin) {
      setAuthMode('real');
      setPinInput('');
      setError('');
    } else if (decoyPin && pinInput === decoyPin) {
      setAuthMode('decoy');
      setPinInput('');
      setError('');
    } else {
      setError('Incorrect PIN. Please try again.');
      setPinInput('');
    }
  };

  // Save Security Settings (Real PIN & Decoy PIN)
  const handleSaveSettings = (e) => {
    e.preventDefault();
    if (newPin) {
      if (newPin.length < 4) return alert('The Master PIN must be at least 4 digits.');
      if (newPin === decoyPin || newPin === newDecoyPin) {
        return alert('The Master PIN and Decoy PIN must be different.');
      }
      localStorage.setItem('locker_pin', newPin);
      setSavedPin(newPin);
    }

    if (newDecoyPin) {
      if (newDecoyPin.length < 4) return alert('The Decoy PIN must be at least 4 digits.');
      if (newDecoyPin === savedPin || newDecoyPin === newPin) {
        return alert('The Decoy PIN and Master PIN must be different.');
      }
      localStorage.setItem('decoy_pin', newDecoyPin);
      setDecoyPin(newDecoyPin);
    }

    setNewPin('');
    setNewDecoyPin('');
    setShowSettings(false);
    alert('Security settings updated!');
  };

  // Upload Photo into current selected album
  const handlePhotoUpload = (e) => {
    const files = Array.from(e.target.files);
    const targetAlbum = activeAlbum === 'All' ? 'Personal' : activeAlbum;

    files.forEach((file) => {
      const reader = new FileReader();
      reader.onloadend = async () => {
        const newPhoto = {
          id: Date.now() + Math.random(),
          name: file.name,
          url: reader.result,
          album: targetAlbum,
          size: (file.size / (1024 * 1024)).toFixed(2) + ' MB',
          date: new Date().toLocaleDateString()
        };

        if (authMode === 'real') {
          await savePhotoToDB(newPhoto);
          loadPhotos();
        } else {
          // Temporary state only in decoy mode
          setPhotos((prev) => [newPhoto, ...prev]);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  // Delete Photo
  const handleDelete = async (id) => {
    if (authMode === 'real') {
      await deletePhotoFromDB(id);
      loadPhotos();
    } else {
      setPhotos((prev) => prev.filter((p) => p.id !== id));
    }
    if (selectedPhoto && selectedPhoto.id === id) {
      setSelectedPhoto(null);
    }
  };

  // Download Photo
  const handleDownload = (photo) => {
    const link = document.createElement('a');
    link.href = photo.url;
    link.download = photo.name || 'vault-photo.png';
    link.click();
  };

  // Filter photos by album & search query
  const filteredPhotos = photos.filter((photo) => {
    const matchesAlbum = activeAlbum === 'All' || photo.album === activeAlbum;
    const matchesSearch = photo.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesAlbum && matchesSearch;
  });

  // LOCK SCREEN
  if (authMode === 'locked') {
    return (
      <div className="lock-container">
        <div className="lock-card">
          <svg
            className="lock-logo"
            viewBox="0 0 32 36"
            role="img"
            aria-label="Photo Locker shield"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M16 2.5 28 7v9.2c0 8.1-5.1 13.8-12 17.3C9.1 30 4 24.3 4 16.2V7l12-4.5Z"
              fill="#38BDF8"
              stroke="#93C5FD"
              strokeWidth="1.5"
            />
            <path
              d="M16 5.5v24.8c5.3-3.1 9-7.7 9-14.1V9.1L16 5.5Z"
              fill="#2563EB"
              opacity=".72"
            />
            <path
              d="m10.2 17.7 3.7 3.7 7.9-8"
              fill="none"
              stroke="#EAF7FF"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <h2>{savedPin ? 'Vault Locked' : 'Setup Photo Vault'}</h2>
          <p className="subtitle">
            {savedPin
              ? 'Enter your PIN to unlock your vault.'
              : 'Create a 4 to 6-digit Master PIN.'}
          </p>

          <form onSubmit={handlePinSubmit}>
            <input
              type="password"
              maxLength="6"
              placeholder="••••"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
              className="pin-input"
              autoFocus
            />
            {error && <p className="error-msg">{error}</p>}
            <button type="submit" className="primary-btn">
              {savedPin ? 'Unlock' : 'Create Vault'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // UNLOCKED GALLERY SCREEN
  return (
    <div className="app-container">
      <header className="navbar">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}logo.png`} alt="Photo Locker logo" className="brand-logo" />
          <div>
            <h1>Private Vault</h1>
            <small>{photos.length} Photos • Auto-lock 60s</small>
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
          {authMode === 'real' && (
            <button onClick={() => setShowSettings(true)} className="secondary-btn">
              Security ⚙️
            </button>
          )}
          <button onClick={() => setAuthMode('locked')} className="lock-btn">
            Lock 🔒
          </button>
        </div>
      </header>

      {/* ALBUMS & SEARCH BAR */}
      <div className="controls-bar">
        <div className="album-tabs">
          {ALBUMS.map((album) => (
            <button
              key={album}
              onClick={() => setActiveAlbum(album)}
              className={`tab-btn ${activeAlbum === album ? 'active' : ''}`}
            >
              {album}
            </button>
          ))}
        </div>

        <input
          type="text"
          placeholder="Search photo name..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="search-input"
        />
      </div>

      {/* GALLERY GRID */}
      <main className="gallery-section">
        {filteredPhotos.length === 0 ? (
          <div className="empty-state">
            <p>{activeAlbum} album is empty.</p>
            <span>Click "+ Add Photos" to add photos to this album.</span>
          </div>
        ) : (
          <div className="photo-grid">
            {filteredPhotos.map((photo) => (
              <div key={photo.id} className="photo-card">
                <span className="album-badge">{photo.album}</span>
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

      {/* FULLSCREEN PREVIEW MODAL */}
      {selectedPhoto && (
        <div className="modal-backdrop" onClick={() => setSelectedPhoto(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <img src={selectedPhoto.url} alt={selectedPhoto.name} />
            <div className="modal-footer">
              <div>
                <p>{selectedPhoto.name}</p>
                <small>{selectedPhoto.album} • {selectedPhoto.date} • {selectedPhoto.size}</small>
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

      {/* SECURITY SETTINGS MODAL (REAL PIN + DECOY PIN) */}
      {showSettings && (
        <div className="modal-backdrop" onClick={() => setShowSettings(false)}>
          <div className="lock-card settings-card" onClick={(e) => e.stopPropagation()}>
            <h2>Security Settings</h2>
            <p className="subtitle">Set your Master PIN and Decoy PIN.</p>

            <form onSubmit={handleSaveSettings}>
              <div className="input-group">
                <label>New Master PIN (Real Vault)</label>
                <input
                  type="password"
                  maxLength="6"
                  placeholder="Leave blank to keep current"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                  className="text-input"
                />
              </div>

              <div className="input-group">
                <label>Fake Decoy PIN {decoyPin ? '(Active ✅)' : '(Not Set)'}</label>
                <input
                  type="password"
                  maxLength="6"
                  placeholder="Shows empty vault when entered"
                  value={newDecoyPin}
                  onChange={(e) => setNewDecoyPin(e.target.value.replace(/\D/g, ''))}
                  className="text-input"
                />
              </div>

              <div className="modal-btns">
                <button type="submit" className="primary-btn">
                  Save Settings
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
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