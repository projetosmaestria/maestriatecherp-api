const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bancoEmpresa = require('../utils/banco_empresa');

/*
 * Os acessos do assistente de IA. Todos levam só o CNPJ (nunca o banco ou o servidor) e o número da conexão
 * (principal.assistente_conexao, mcp/conexoes.js), conferida no banco a cada uso:
 *
 *   conexão    1 hora: o que o assistente envia em Authorization: Bearer. Vale só no /mcp;
 *   código     2 minutos, um uso: volta ao assistente depois da autorização e é trocado pela conexão;
 *   renovação  troca uma conexão vencida por outra. `n` é a vez: só a última emitida vale;
 *   cliente    identificação de um assistente que se registra (POST /mcp/oauth/registrar): leva os endereços de retorno.
 *
 *   remota     conexão ou renovação de uma empresa com servidor próprio (mcp/central.js): leva dentro o acesso assinado pela
 *              API do cliente, que é quem o confere. Vale só na API central.
 *
 * São assinados com uma chave derivada do SECRET: o resto da API não os reconhece (nem no x-access-token), e um não serve
 * no lugar do outro (tipo). Nenhum fica guardado no banco.
 *
 *   interno    1 minuto, criado a cada consulta e usado só pelo próprio servidor para chamar a API como o usuário (tipo
 *              'assistente'; o verificarjwt o limita à lista de mcp/rotas.js). Nunca sai deste processo.
 */
const TIPO_INTERNO = 'assistente';
const PUBLICO = 'saxweb-mcp';
const ALGORITMO = 'HS256';
const VALIDADE_CONEXAO = 3600;
const VALIDADE_CODIGO = 120;
const VALIDADE_INTERNO = 60;

class ErroConexao extends Error {}

const chaveConexao = () => {
	if (!process.env.SECRET) throw new Error('SECRET não configurado.');
	return crypto.createHmac('sha256', process.env.SECRET).update('saxweb-mcp-conexao').digest();
};

const assinar = (tipo, dados, segundos) => jwt.sign({ ...dados, tipo }, chaveConexao(), { algorithm: ALGORITMO, audience: PUBLICO, ...(segundos ? { expiresIn: segundos } : {}) });

function ler(tipo, token) {
	let d;
	try {
		d = jwt.verify(String(token || ''), chaveConexao(), { algorithms: [ALGORITMO], audience: PUBLICO });
	} catch (e) {
		throw new ErroConexao(e.name === 'TokenExpiredError' ? 'Conexão vencida.' : 'Conexão inválida.');
	}
	if (d.tipo !== tipo) throw new ErroConexao('Conexão inválida.');
	return d;
}

function daConexao({ id, cnpj }) {
	const dados = { id: Number(id) };
	if (!Number.isInteger(dados.id) || dados.id <= 0) throw new ErroConexao('Conexão inválida.');
	if (bancoEmpresa.multiEmpresa() && !cnpj) throw new ErroConexao('Conexão sem empresa.');
	return cnpj ? { ...dados, cnpj: String(cnpj) } : dados;
}

const emitirConexao = (c, segundos = VALIDADE_CONEXAO) => assinar('conexao', daConexao(c), segundos);
const emitirCodigo = (c, segundos = VALIDADE_CODIGO) => assinar('codigo', daConexao(c), segundos);
const emitirRenovacao = (c, n) => assinar('renovacao', { ...daConexao(c), n: Number(n) });
const emitirCliente = (retornos) => assinar('cliente', { retornos });

function lerDaConexao(tipo, token) {
	const d = ler(tipo, token);
	return { ...daConexao(d), vence: d.exp, n: d.n };
}

const lerConexao = (token) => lerDaConexao('conexao', token);
const lerCodigo = (token) => lerDaConexao('codigo', token);
const lerRenovacao = (token) => lerDaConexao('renovacao', token);
const lerCliente = (token) => ler('cliente', token).retornos || [];

/** Acesso de empresa com servidor próprio. qual = conexao ou renovacao. */
const emitirRemota = (qual, cnpj, token, segundos) => assinar(`remota_${qual}`, { cnpj, token }, segundos);
/** { cnpj, token, vence }, ou null quando não é um acesso desses. */
function lerRemota(qual, token) {
	const d = jwt.decode(String(token || ''));
	if (!d || d.tipo !== `remota_${qual}`) return null;
	const { cnpj, token: doCliente, exp } = ler(`remota_${qual}`, token);
	return { cnpj, token: doCliente, vence: exp };
}
/** CNPJ de um código, sem conferir a assinatura: só para saber qual API o confere. */
function cnpjDoCodigo(token) {
	const d = jwt.decode(String(token || ''));
	return d && d.tipo === 'codigo' && typeof d.cnpj === 'string' ? d.cnpj : null;
}

/** Acesso interno do colaborador; nunca leva "restrito" nem "acessado_por". */
function emitirInterno({ codigo, empresa }) {
	const dados = { codigo: Number(codigo), tipo: TIPO_INTERNO };
	if (!Number.isInteger(dados.codigo) || dados.codigo <= 0) throw new ErroConexao('Conexão sem usuário.');
	if (bancoEmpresa.multiEmpresa() && !(empresa && empresa.cnpj && empresa.prefixo)) throw new ErroConexao('Conexão sem empresa.');
	if (empresa) dados.empresa = { cnpj: empresa.cnpj, prefixo: empresa.prefixo, ip: empresa.ip };
	return jwt.sign(dados, process.env.SECRET, { algorithm: ALGORITMO, expiresIn: VALIDADE_INTERNO });
}

module.exports = {
	TIPO_INTERNO, VALIDADE_CONEXAO, ErroConexao, emitirConexao, emitirCodigo, emitirRenovacao, emitirCliente, emitirInterno,
	lerConexao, lerCodigo, lerRenovacao, lerCliente, emitirRemota, lerRemota, cnpjDoCodigo,
};
