<?php

/** @var \Laravel\Lumen\Routing\Router $router */

use App\Providers\BangumiServiceProvider as BangumiServiceProvider;
use App\Services\LiveactionResolver;
use Illuminate\Http\Request;

/**
 * Bangumi username of the request's access token, null if invalid. Cached per
 * instance for a few minutes to spare Bangumi a request per call.
 */
function liveactionBangumiUser(Request $request): ?string
{
    static $cache = [];
    $authHeader = (string) $request->header('Authorization', '');
    if (!$authHeader) {
        return null;
    }
    $key = hash('sha256', $authHeader);
    if (isset($cache[$key]) && $cache[$key]['expires'] > time()) {
        return $cache[$key]['user'];
    }
    $userinfo = BangumiServiceProvider::getUserInfo($authHeader);
    $user = json_decode((string) $userinfo['body'], true);
    if ($userinfo['status'] !== 200 || empty($user['username'])) {
        return null;
    }
    $cache[$key] = ['user' => $user['username'], 'expires' => time() + 600];
    return $user['username'];
}

$router->group(['prefix' => 'liveaction'], function () use ($router) {
    /** Personal data (streaming provider, region, stream ID) of the Bangumi user */
    $router->get('extensions', function (Request $request) {
        $user = liveactionBangumiUser($request);
        if (!$user) {
            return response()->json(['error' => 'Invalid Bangumi session'], 401);
        }
        return response()->json((object) LiveactionResolver::getUserExtensions($user));
    });

    $router->put('extension/{id:\d+}', function (Request $request, int $id) {
        $user = liveactionBangumiUser($request);
        if (!$user) {
            return response()->json(['error' => 'Invalid Bangumi session'], 401);
        }
        return response()->json((object) LiveactionResolver::setUserExtension($user, $id, $request->all()));
    });

    $router->get('meta/{id:\d+}', function (int $id) {
        $meta = LiveactionResolver::getMeta($id);
        if (!$meta) {
            return response()->json(['error' => 'Not found'], 404);
        }
        return response()->json($meta);
    });

    $router->get('tmdb/search/{type:movie|tv}', function (Request $request, string $type) {
        $query = trim((string) $request->input('query', ''));
        if (!$query) {
            return response()->json([]);
        }
        $year = intval($request->input('year', 0)) ?: null;
        return response()->json(LiveactionResolver::searchTmdb($type, $query, $year));
    });

    $router->get('tmdb/{type:movie|tv}/{id:\d+}', function (string $type, int $id) {
        $details = LiveactionResolver::tmdbDetails($type, $id);
        if (!$details) {
            return response()->json(['error' => 'Not found'], 404);
        }
        return response()->json($details);
    });

    /**
     * Manual Bangumi → TMDB mapping, shared by all users.
     * Requires a valid Bangumi access token to prevent anonymous vandalism.
     */
    $router->put('mapping/{id:\d+}', function (Request $request, int $id) {
        $authHeader = (string) $request->header('Authorization', '');
        if (!$authHeader) {
            return response()->json(['error' => 'No authorization header'], 401);
        }
        $userinfo = BangumiServiceProvider::getUserInfo($authHeader);
        $user = json_decode((string) $userinfo['body'], true);
        if ($userinfo['status'] !== 200 || empty($user['username'])) {
            return response()->json(['error' => 'Invalid Bangumi session'], 401);
        }
        LiveactionResolver::setMapping(
            $id,
            (string) $request->input('type', 'tv'),
            intval($request->input('tmdb', 0)) ?: null,
            intval($request->input('season', 1)),
            intval($request->input('anisearch', 0)) ?: null,
            LiveactionResolver::normalizeMdlSlug((string) $request->input('mdl', '')),
            $user['username'],
            LiveactionResolver::normalizeTraktSlug((string) $request->input('trakt', '')),
            LiveactionResolver::normalizeSimklId((string) $request->input('simkl', ''))
        );
        return response()->json(LiveactionResolver::getMeta($id, true));
    });
});
