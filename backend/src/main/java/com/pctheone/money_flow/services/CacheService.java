package com.pctheone.money_flow.services;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Cache e contadores no Redis (compartilhados entre reinícios do backend). Se o Redis cair, cada operação cai para uma
 * memória local, então o app continua funcionando (só sem a persistência/compartilhamento).
 */
@Service
public class CacheService {

    private static final Logger log = LoggerFactory.getLogger(CacheService.class);

    private record Entry(String value, long expiresAt) {}

    @Autowired(required = false)
    StringRedisTemplate redis;

    private final Map<String, Entry> local = new ConcurrentHashMap<>();
    private volatile long lastWarn;

    private void warn(RuntimeException e) {
        long now = System.currentTimeMillis();
        if (now - lastWarn > 60_000) {
            lastWarn = now;
            log.warn("Redis indisponível, usando memória local: {}", e.getMessage());
        }
    }

    /** O Redis está respondendo agora? */
    public boolean redisUp() {
        try {
            return redis != null && "PONG".equalsIgnoreCase(redis.getConnectionFactory().getConnection().ping());
        } catch (RuntimeException e) {
            return false;
        }
    }

    public String get(String key) {
        try {
            if (redis != null) return redis.opsForValue().get(key);
        } catch (RuntimeException e) {
            warn(e);
        }
        Entry e = local.get(key);
        if (e == null || e.expiresAt < System.currentTimeMillis()) { local.remove(key); return null; }
        return e.value;
    }

    public void put(String key, String value, Duration ttl) {
        try {
            if (redis != null) { redis.opsForValue().set(key, value, ttl); return; }
        } catch (RuntimeException e) {
            warn(e);
        }
        local.put(key, new Entry(value, System.currentTimeMillis() + ttl.toMillis()));
    }

    public boolean exists(String key) {
        return get(key) != null;
    }

    public void delete(String key) {
        try {
            if (redis != null) redis.delete(key);
        } catch (RuntimeException e) {
            warn(e);
        }
        local.remove(key);
    }

    /** Soma 1 ao contador; o prazo vale a partir do primeiro incremento (janela fixa). */
    public long increment(String key, Duration ttl) {
        try {
            if (redis != null) {
                Long n = redis.opsForValue().increment(key);
                if (n != null && n == 1L) redis.expire(key, ttl);
                return n == null ? 0 : n;
            }
        } catch (RuntimeException e) {
            warn(e);
        }
        long now = System.currentTimeMillis();
        Entry e = local.get(key);
        long next = (e == null || e.expiresAt < now) ? 1 : Long.parseLong(e.value) + 1;
        local.put(key, new Entry(String.valueOf(next), e == null || e.expiresAt < now ? now + ttl.toMillis() : e.expiresAt));
        return next;
    }

    public long count(String key) {
        String v = get(key);
        return v == null ? 0 : Long.parseLong(v);
    }

    /** Remove todas as chaves com o prefixo (usado ao invalidar caches). */
    public void deleteByPrefix(String prefix) {
        try {
            if (redis != null) {
                var keys = redis.keys(prefix + "*");
                if (keys != null && !keys.isEmpty()) redis.delete(keys);
            }
        } catch (RuntimeException e) {
            warn(e);
        }
        local.keySet().removeIf(k -> k.startsWith(prefix));
    }
}
