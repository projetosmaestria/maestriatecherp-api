const crypto = require('crypto');
const cripto = require('../../services/marketplace/mercado_livre/cripto');

// Chaves geradas no teste (nenhuma chave real)
const CHAVE = crypto.randomBytes(32).toString('base64');
const OUTRA = crypto.randomBytes(32).toString('hex');
const env = { MARKETPLACE_CHAVE_CRIPTOGRAFIA: CHAVE };

describe('criptografia dos acessos (AES-256-GCM)', () => {
    test('cifra e decifra com o mesmo contexto; o valor gravado não contém o texto', () => {
        const gravado = cripto.cifrar('APP_USR-token-ficticio', 'MERCADO_LIVRE:123', env);
        expect(gravado).toMatch(/^v1\.[0-9a-f]{8}\.[\w-]+\.[\w-]+\.[\w-]+$/);
        expect(gravado).not.toContain('token-ficticio');
        expect(cripto.decifrar(gravado, 'MERCADO_LIVRE:123', env)).toBe('APP_USR-token-ficticio');
    });

    test('cada gravação usa um IV novo', () => {
        expect(cripto.cifrar('x', 'c', env)).not.toBe(cripto.cifrar('x', 'c', env));
    });

    test('recusa outro contexto (valor copiado para outra conta), valor alterado e outra chave', () => {
        const gravado = cripto.cifrar('segredo', 'MERCADO_LIVRE:123', env);
        expect(() => cripto.decifrar(gravado, 'MERCADO_LIVRE:999', env)).toThrow(cripto.ErroChave);
        const partes = gravado.split('.');
        partes[4] = (partes[4][0] === 'A' ? 'B' : 'A') + partes[4].slice(1);
        expect(() => cripto.decifrar(partes.join('.'), 'MERCADO_LIVRE:123', env)).toThrow(cripto.ErroChave);
        expect(() => cripto.decifrar(gravado, 'MERCADO_LIVRE:123', { MARKETPLACE_CHAVE_CRIPTOGRAFIA: OUTRA })).toThrow(/outra chave/);
    });

    test('troca de chave: lê com a anterior e avisa que precisa regravar', () => {
        const antigo = cripto.cifrar('segredo', 'c', env);
        const novoEnv = { MARKETPLACE_CHAVE_CRIPTOGRAFIA: OUTRA, MARKETPLACE_CHAVE_ANTERIOR: CHAVE };
        expect(cripto.decifrar(antigo, 'c', novoEnv)).toBe('segredo');
        expect(cripto.precisaRecifrar(antigo, novoEnv)).toBe(true);
        expect(cripto.precisaRecifrar(cripto.cifrar('segredo', 'c', novoEnv), novoEnv)).toBe(false);
    });

    test('sem chave ou com chave de tamanho errado não grava', () => {
        expect(() => cripto.cifrar('x', 'c', {})).toThrow(/não está configurada/);
        expect(() => cripto.cifrar('x', 'c', { MARKETPLACE_CHAVE_CRIPTOGRAFIA: 'curta' })).toThrow(/inválida/);
        expect(cripto.cifrar('', 'c', env)).toBeNull();
        expect(cripto.decifrar(null, 'c', env)).toBeNull();
    });

    test('chave derivada é diferente da chave de criptografia e estável', () => {
        const a = cripto.chaveDerivada('oauth-state', env);
        expect(a.equals(Buffer.from(CHAVE, 'base64'))).toBe(false);
        expect(a.equals(cripto.chaveDerivada('oauth-state', env))).toBe(true);
        expect(a.equals(cripto.chaveDerivada('oauth-pkce', env))).toBe(false);
    });
});
