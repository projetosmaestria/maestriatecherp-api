const empresasXkey = require('../geral/empresa_cnpj');

/*
 * Validação do que o portal envia para criar a base de um cliente novo (POST /implantacao).
 *
 * Corpo:
 *   prefixo      prefixo dos bancos (<prefixo>_principal, <prefixo>_publico...): minúsculas, números e _, começando por letra
 *   ip           IP do servidor de banco onde os bancos serão criados (com DB_LOCAL_HOST, em desenvolvimento, é ignorado)
 *   pacotes      o que a base já traz pronto: só "comercio" por enquanto (padrão)
 *   empresa      { cnpj, razao_social, nome_fantasia, inscricao_estadual, regime_tributario ('S' Simples | 'N' normal),
 *                  cnae, telefone, email, site, endereco: { cep, logradouro, numero, complemento, bairro, cidade, uf, codigo_ibge } }
 *   supervisor   { nome, email, apelido?, senha } (apelido = login; a senha é a provisória: o supervisor troca no primeiro acesso)
 *
 * Devolve { dados, erros }: erros é a lista de problemas (a rota responde 422 com ela).
 */

const PACOTES = ['comercio'];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
// Prefixos de bases que não são de cliente (nunca recebem uma implantação)
const RESERVADOS = ['engepad', 'demo', 'modelo', 'implantacao', 'homologacao', 'novo', 'teste', 'xkey', 'xkeyhosts', 'mysql', 'sys', 'information_schema', 'performance_schema'];
const SENHA_MINIMA = 8;

const texto = (valor, max) => String(valor === undefined || valor === null ? '' : valor).trim().slice(0, max);
const soDigitos = (valor) => String(valor || '').replace(/\D/g, '');

/** IPv4 válido, fora do que nunca é servidor de banco de cliente (0.0.0.0, loopback e a faixa de metadados 169.254.x.x). */
function ipValido(ip) {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
	if (!m) return false;
	const partes = m.slice(1).map(Number);
	if (partes.some((p) => p > 255)) return false;
	if (partes[0] === 0 || partes[0] === 127 || partes[0] >= 224) return false;
	if (partes[0] === 169 && partes[1] === 254) return false;
	return true;
}

function emailValido(email) {
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 100;
}

/** Senha provisória: o mínimo de tamanho e letras e números (o supervisor troca no primeiro acesso). */
function senhaFraca(senha) {
	if (senha.length < SENHA_MINIMA) return `A senha do supervisor precisa ter pelo menos ${SENHA_MINIMA} caracteres.`;
	if (!/[A-Za-z]/.test(senha) || !/\d/.test(senha)) return 'A senha do supervisor precisa ter letras e números.';
	return null;
}

function validar(corpo) {
	const erros = [];
	const c = corpo && typeof corpo === 'object' ? corpo : {};
	const e = c.empresa && typeof c.empresa === 'object' ? c.empresa : {};
	const end = e.endereco && typeof e.endereco === 'object' ? e.endereco : {};
	const s = c.supervisor && typeof c.supervisor === 'object' ? c.supervisor : {};

	const prefixo = texto(c.prefixo, 30);
	if (!/^[a-z][a-z0-9_]{1,29}$/.test(prefixo)) {
		erros.push('prefixo: informe de 2 a 30 caracteres, só minúsculas, números e _, começando por letra.');
	} else if (RESERVADOS.includes(prefixo)) {
		erros.push(`prefixo: "${prefixo}" é reservado e não pode ser de cliente.`);
	}

	const ip = texto(c.ip, 45);
	if (!ipValido(ip)) erros.push('ip: informe o IPv4 do servidor de banco (não vale 0.0.0.0, 127.x.x.x nem 169.254.x.x).');

	const pacotes = Array.isArray(c.pacotes) && c.pacotes.length ? c.pacotes.map((p) => texto(p, 30).toLowerCase()) : ['comercio'];
	pacotes.filter((p) => !PACOTES.includes(p)).forEach((p) => erros.push(`pacotes: "${p}" ainda não existe (disponível: ${PACOTES.join(', ')}).`));

	const cnpj = empresasXkey.normalizarCnpj(e.cnpj);
	if (!empresasXkey.cnpjValido(cnpj)) erros.push('empresa.cnpj: CNPJ inválido.');
	const razao = texto(e.razao_social, 60);
	if (!razao) erros.push('empresa.razao_social: obrigatória.');
	const fantasia = texto(e.nome_fantasia, 60) || razao;
	const regime = texto(e.regime_tributario, 2).toUpperCase();
	if (!['S', 'N'].includes(regime)) erros.push('empresa.regime_tributario: informe S (Simples Nacional) ou N (regime normal).');
	const email = texto(e.email, 100);
	if (email && !emailValido(email)) erros.push('empresa.email: e-mail inválido.');
	const uf = texto(end.uf, 2).toUpperCase();
	if (!UFS.includes(uf)) erros.push('empresa.endereco.uf: informe a sigla de uma UF.');
	const cep = soDigitos(end.cep);
	if (cep.length !== 8) erros.push('empresa.endereco.cep: informe o CEP com 8 dígitos.');
	['logradouro', 'numero', 'bairro', 'cidade'].forEach((campo) => {
		if (!texto(end[campo], 60)) erros.push(`empresa.endereco.${campo}: obrigatório.`);
	});

	const nomeSup = texto(s.nome, 50);
	if (!nomeSup) erros.push('supervisor.nome: obrigatório.');
	const emailSup = texto(s.email, 50);
	if (!emailValido(emailSup)) erros.push('supervisor.email: e-mail inválido (até 50 caracteres).');
	// Login do supervisor (cad_vend.APELIDO, até 20 caracteres): sem ele vale a parte do e-mail antes do @
	const apelidoSup = texto(s.apelido, 20).toUpperCase();
	if (apelidoSup && !/^[A-Z0-9._-]{3,20}$/.test(apelidoSup)) erros.push('supervisor.apelido: de 3 a 20 caracteres (letras, números, ponto, hífen ou _).');
	const senha = typeof s.senha === 'string' ? s.senha : '';
	const fraca = senhaFraca(senha);
	if (fraca) erros.push(fraca);

	const dados = {
		prefixo,
		ip,
		pacotes: [...new Set(pacotes)],
		empresa: {
			cnpj,
			razao_social: razao,
			nome_fantasia: fantasia,
			inscricao_estadual: texto(e.inscricao_estadual, 20),
			regime_tributario: regime,
			cnae: texto(e.cnae, 20),
			telefone: texto(e.telefone, 20),
			email,
			site: texto(e.site, 100),
			endereco: {
				cep: cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '',
				logradouro: texto(end.logradouro, 60),
				numero: texto(end.numero, 10),
				complemento: texto(end.complemento, 60),
				bairro: texto(end.bairro, 60),
				cidade: texto(end.cidade, 60),
				uf,
				codigo_ibge: soDigitos(end.codigo_ibge).slice(0, 7),
			},
		},
		supervisor: { nome: nomeSup, email: emailSup, apelido: apelidoSup, senha },
	};
	return { dados, erros };
}

module.exports = { validar, ipValido, senhaFraca, PACOTES, RESERVADOS };
