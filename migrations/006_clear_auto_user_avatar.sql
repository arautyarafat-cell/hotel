-- Remove default avatar photo automatically assigned during initial setup
UPDATE users
SET avatar_url = ''
WHERE avatar_url = '/src/assets/images/avatar_director_1797092826807.jpg';
