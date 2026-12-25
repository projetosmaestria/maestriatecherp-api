const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bancoEmpresa = require('../utils/banco_empresa');

/*
 * Os dois acessos do assistente de IA:
 *
 *   conexão  o que o assistente (Claude, ChatGPT) guarda e envia em Authorization: Bearer. Vale só no /mcp: é assinado com
 *            uma chave derivada do SECRET, então o resto da API não o reconhece (nem no x-access-token).
 *   interno  de 1 minuto, criado a cada consulta e usado só pelo próprio servidor para chamar a API como o usuário
 *            (tipo 'assistente'; o verificarjwt o limita à lista de mcp/rotas.js). Nunca sai deste processo.
 *
 * Os dois levam o colaborador e a empresa do login. Nenhum leva "restrito" nem "acessado_por": o Acesso restrito e o
 * "Acessar como" não usam assistente.
 */
const TIPO_INTERNO = 'assistente';
const PUBLICO = 'saxweb-mcp';
const ALGORITMO = 'HS256';
const VALIDADE_CONEXAO = 3600;
const VALIDADE_INTERNO = 60;

class ErroConexao extends Error {}

const chaveConexao = () => {
	if (!process.env.SECRET) throw new Error('SECRET não configurado.');
	return crypto.createHmac('sha256', process.env.SECRET).update('saxweb-mcp-conexao').digest();
};

function dadosDoUsuario({ codigo, empresa }) {
	const dados = { codigo: Number(codigo) };
	if (!Number.isInteger(dados.codigo) || dados.codigo <= 0) throw new ErroConexao('Conexão sem usuário.');
	if (bancoEmpresa.multiEmpresa() && !(empresa && empresa.cnpj && empresa.prefixo)) throw new ErroConexao('Conexão sem empresa.');
	if (empresa) dados.empresa = { cnpj: empresa.cnpj, prefixo: empresa.prefixo, ip: empresa.ip };
	return dados;
}

const emitirConexao = (usuario, segundos = VALIDADE_CONEXAO) =>
	jwt.sign(dadosDoUsuario(usuario), chaveConexao(), { algorithm: ALGORITMO, audience: PUBLICO, expiresIn: segundos });

/** Usuário e empresa da conexão, ou ErroConexao (vencida, inválida ou de outro serviço). */
function lerConexao(token) {
	let d;
	try {
		d = jwt.verify(String(token || ''), chaveConexao(), { algorithms: [ALGORITMO], audience: PUBLICO });
	} catch (e) {
		throw new ErroConexao(e.name === 'TokenExpiredError' ? 'Conexão vencida.' : 'Conexão inválida.');
	}
	return { ...dadosDoUsuario(d), vence: d.exp };
}

const emitirInterno = (usuario) =>
	jwt.sign({ ...dadosDoUsuario(usuario), tipo: TIPO_INTERNO }, process.env.SECRET, { algorithm: ALGORITMO, expiresIn: VALIDADE_INTERNO });

module.exports = { TIPO_INTERNO, ErroConexao, emitirConexao, lerConexao, emitirInterno };
