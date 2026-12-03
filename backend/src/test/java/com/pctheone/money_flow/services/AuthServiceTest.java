package com.pctheone.money_flow.services;

import com.pctheone.money_flow.entities.OwnerEntity;
import com.pctheone.money_flow.repositories.OwnerRepository;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

import javax.crypto.SecretKey;
import java.util.Optional;

public class AuthServiceTest {
    Logger log = LoggerFactory.getLogger(AuthServiceTest.class);

    OwnerRepository ownerRepository = Mockito.mock(OwnerRepository.class);
    @Test
    void encryptString(){
        AuthService service = new AuthService(new BCryptPasswordEncoder(), ownerRepository);
        String pass = "coxinha123";
        String hashPass = service.encodePassword(pass);
        log.info(hashPass);

        Assertions.assertNotNull(hashPass);
        Assertions.assertEquals(60, hashPass.length());
    }

    @Test
    void authenticateSuccessfully(){
        String hash = new BCryptPasswordEncoder().encode("coxinha123");

        OwnerEntity ownerEntity = new OwnerEntity(1, "G", "g@gmail.com", null, hash);
        Mockito.when(ownerRepository.findByEmail(ArgumentMatchers.any())).thenReturn(Optional.of(ownerEntity));

        AuthService service = new AuthService(new BCryptPasswordEncoder(), ownerRepository);
        Optional<Integer> result = service.authenticate("theone@gmail.com", "coxinha123");

        Assertions.assertEquals(Optional.of(1), result);

    }

    @Test
    void authenticateWithWrongPassword(){
        String hash = new BCryptPasswordEncoder().encode("coxinha123");

        OwnerEntity ownerEntity = new OwnerEntity(1, "G", "g@gmail.com", null, hash);
        Mockito.when(ownerRepository.findByEmail(ArgumentMatchers.any())).thenReturn(Optional.of(ownerEntity));

        AuthService service = new AuthService(new BCryptPasswordEncoder(), ownerRepository);
        Optional<Integer> result = service.authenticate("theone@gmail.com", "otherpassword123");

        Assertions.assertEquals(Optional.empty(), result);

    }


    @Test
    void authenticateWithUnknownEmail(){
        Mockito.when(ownerRepository.findByEmail(ArgumentMatchers.any())).thenReturn(Optional.empty());

        AuthService service = new AuthService(new BCryptPasswordEncoder(), ownerRepository);
        Optional<Integer> result = service.authenticate("theone@gmail.com", "otherpassword123");

        Assertions.assertEquals(Optional.empty(), result);

    }

    @Test
    void changePasswordRequiresCurrentPassword(){
        OwnerEntity owner = new OwnerEntity(1, "G", "g@gmail.com", null, new BCryptPasswordEncoder().encode("coxinha123"));
        Mockito.when(ownerRepository.findById(1)).thenReturn(Optional.of(owner));
        AuthService service = new AuthService(new BCryptPasswordEncoder(), ownerRepository);

        Assertions.assertEquals("A senha atual está incorreta.", service.changePassword(1, "errada", "novasenha123"));
        Assertions.assertEquals("A nova senha precisa ter pelo menos 8 caracteres.", service.changePassword(1, "coxinha123", "curta"));
        Mockito.verify(ownerRepository, Mockito.never()).save(ArgumentMatchers.any());
    }

    @Test
    void changePasswordStoresNewHash(){
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
        OwnerEntity owner = new OwnerEntity(1, "G", "g@gmail.com", null, encoder.encode("coxinha123"));
        Mockito.when(ownerRepository.findById(1)).thenReturn(Optional.of(owner));
        AuthService service = new AuthService(encoder, ownerRepository);

        Assertions.assertNull(service.changePassword(1, "coxinha123", "novasenha123"));
        Assertions.assertTrue(encoder.matches("novasenha123", owner.getPasswordHash()));
        Mockito.verify(ownerRepository).save(owner);
    }

    @Test
    void blankJwtSecretIsRejectedAtStartup(){
        AuthService service = new AuthService(new BCryptPasswordEncoder(), ownerRepository);
        service.jwtSecret = "";
        Assertions.assertThrows(IllegalStateException.class, service::validateJwtSecret);

        service.jwtSecret = "tmpGFRC21ovxZhKhbd11YOC3Kw8YDyg5KcBb1dlMY0c=";
        Assertions.assertDoesNotThrow(service::validateJwtSecret);
    }

    @Test
    void decodeToken(){

        Integer ownerId = 1;
        AuthService service = new AuthService(new BCryptPasswordEncoder(), ownerRepository);
        service.jwtExpiration = 3600000L;
        service.jwtSecret = "tmpGFRC21ovxZhKhbd11YOC3Kw8YDyg5KcBb1dlMY0c=";

        String token = service.generateToken(ownerId);

        SecretKey key = Keys.hmacShaKeyFor(Decoders.BASE64.decode(service.jwtSecret));

        Claims claims = Jwts.parser()
                .verifyWith(key)
                .build()
                .parseSignedClaims(token)
                .getPayload();

        String subject = claims.getSubject();

        Assertions.assertEquals(ownerId.toString(), subject);


    }
}
