const { createHash, randomInt } = require('crypto');

/*
 * Senhas dos colaboradores (cad_vend.SENHA) no mesmo formato do SAX desktop:
 *
 *   - SHA-256 em hexadecimal (64 caracteres) — formato atual; é o que o desktop grava na troca de senha
 *     (ALTERARSENHA.pas) e o que o SAX Web grava;
 *   - "MD5-crypt" antigo do desktop: GerarMD5 ("$1$tempero$hash") e GerarMD5_New ("#1#tempero#hash"),
 *     GeracaoMD5.pas. O desktop (Delphi 2007, texto em bytes latin1) ainda aceita esses formatos no login
 *     (uUsuarioUtils.loginSAX) e na senha atual da troca. A senha inicial de um colaborador novo é
 *     GerarMD5_New('') com tempero aleatório (CadVendedores.pas), por isso esse formato continua existindo.
 *
 * A implementação reproduz o código do desktop byte a byte, inclusive a diferença em relação ao md5-crypt
 * padrão no laço inicial (senhas com mais de 16 caracteres só acrescentam o primeiro bloco de 16).
 */

const ITOA64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const bytes = (texto) => Buffer.from(String(texto ?? ''), 'latin1');
const md5 = (buffer) => createHash('md5').update(buffer).digest();

function to64(v, n) {
	let ret = '';
	while (n - 1 >= 0) {
		n -= 1;
		ret += ITOA64.charAt(v & 63);
		v >>>= 6;
	}
	return ret;
}

/** GerarMD5 (magia "$1$") ou GerarMD5_New (magia "#1#") do desktop. */
function md5Desktop(senha, tempero, magia) {
	const s = bytes(senha);
	const sal = bytes(String(tempero || '').slice(0, 8));
	let final = md5(Buffer.concat([s, sal, s]));
	const partes = [s, bytes(magia), sal];

	// Laço do desktop: "for i := Length(Senha) downto 1" com saída quando sobram menos de 16
	let j = s.length;
	for (let i = s.length; i >= 1; i--) {
		partes.push(final.subarray(0, j > 16 ? 16 : j));
		j -= 16;
		if (j < 16) break;
	}
	for (let i = s.length; i > 0; i >>= 1) {
		partes.push((i & 1) === 1 ? Buffer.from([0]) : s.subarray(0, 1));
	}
	final = md5(Buffer.concat(partes));

	for (let i = 0; i < 1000; i++) {
		const ctx = [];
		ctx.push((i & 1) ? s : final.subarray(0, 16));
		if (i % 3) ctx.push(sal);
		if (i % 7) ctx.push(s);
		ctx.push((i & 1) ? final.subarray(0, 16) : s);
		final = md5(Buffer.concat(ctx));
	}

	const v = [...final];
	const separador = magia === '#1#' ? '#' : '$';
	const hash = to64((v[0] << 16) | (v[6] << 8) | v[12], 4)
		+ to64((v[1] << 16) | (v[7] << 8) | v[13], 4)
		+ to64((v[2] << 16) | (v[8] << 8) | v[14], 4)
		+ to64((v[3] << 16) | (v[9] << 8) | v[15], 4)
		+ to64((v[4] << 16) | (v[10] << 8) | v[5], 4)
		+ to64(v[11], 2);
	return magia + sal.toString('latin1') + separador + hash;
}

function temperoAleatorio() {
	let t = '';
	for (let i = 0; i < 8; i++) t += ITOA64.charAt(randomInt(1, ITOA64.length));
	return t;
}

/** SHA-256 em hexadecimal, como o desktop e o SAX Web gravam. */
function sha256(senha) {
	return createHash('sha256').update(String(senha ?? '')).digest('hex');
}

/** A senha confere com o que está gravado (SHA-256, GerarMD5 ou GerarMD5_New)? */
function confere(senha, gravada) {
	const g = String(gravada ?? '');
	if (!g) return false;
	if (g === sha256(senha)) return true;
	const tempero = g.substr(3, 8);
	if (g.startsWith('$1$') && g === md5Desktop(senha, tempero, '$1$')) return true;
	if (g.startsWith('#1#') && g === md5Desktop(senha, tempero, '#1#')) return true;
	return false;
}

/** Formato antigo (MD5 do desktop): no login certo o SAX Web regrava em SHA-256. */
function formatoAntigo(gravada) {
	const g = String(gravada ?? '');
	return g.startsWith('$1$') || g.startsWith('#1#');
}

/** Senha inicial de um colaborador novo: senha em branco no formato que o desktop grava (GerarMD5_New('')). */
function senhaInicial() {
	return md5Desktop('', temperoAleatorio(), '#1#');
}

/**
 * Regras da senha nova. Com "Exigir senhas fortes" (ATIVAR_SENHAS_FORTES) vale o validarSenhaForte do desktop
 * (ALTERARSENHA.pas): 8 ou mais caracteres, 1 número e 1 caractere especial. Sem o parâmetro, só não pode ser vazia.
 * Devolve a lista do que falta (vazia = senha aceita).
 */
function pendenciasSenha(senha, forte) {
	const s = String(senha ?? '');
	if (!s.trim()) return ['a senha não pode ficar em branco'];
	if (!forte) return [];
	const falta = [];
	if (s.trim().length < 8) falta.push('8 (oito) ou mais caracteres');
	if (!/\d/.test(s)) falta.push('1 (um) número');
	if (!/[^A-Za-z0-9\s]/.test(s)) falta.push('1 (um) caractere especial (ex.: ! @ # $ %)');
	return falta;
}

function mensagemSenhaFraca(pendencias) {
	if (!pendencias.length) return '';
	if (pendencias.length === 1 && pendencias[0].startsWith('a senha')) return 'Informe a senha nova: a senha não pode ficar em branco.';
	return `A senha nova deve conter: ${pendencias.join(', ')}.`;
}

module.exports = { sha256, confere, formatoAntigo, senhaInicial, md5Desktop, pendenciasSenha, mensagemSenhaFraca, temperoAleatorio };
