const fetch = require('node-fetch');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const EmpresaService = require('./empresa');
const { normalizarCnpj } = require('../geral/empresa_cnpj');

/*
 * Ativar ou atualizar empresa (SAX desktop: Configurações > Supervisor, TCAD.ConsultaDadosEmpresa em _Shared/DADOS.pas):
 * busca o CNPJ no cadastro da Xkey e atualiza a empresa com os dados de lá. No SAX Web só atualiza empresa que já
 * existe (criar continua com o suporte ou o desktop) e o usuário escolhe os campos.
 *
 * O desktop também grava a data de ativação direto no banco da Xkey (AtualizarDataAtivacao): a API não tem acesso a ele.
 */

const URL_PADRAO = 'https://app.xkeysti.com.br/api/v1/getClientByCnpj';
const TEMPO_LIMITE_MS = 10000;

class ErroXkey extends Error {
	constructor(mensagem, status) {
		super(mensagem);
		this.status = status;
	}
}

// Campo da empresa: campo da resposta da Xkey (os mesmos que o desktop preenche; nome fantasia fica o do cadastro)
const CAMPOS = {
	razao_social: 'razao_social', cep: 'cep', endereco: 'endereco', numero: 'numero', bairro: 'bairro', cidade: 'cidade', estado: 'uf',
	telefone: 'telefone1', fax: 'telefone2', site: 'site', email: 'email',
};
const SO_DIGITOS = new Set(['cep', 'telefone', 'fax']);

const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const texto = (v) => String(v ?? '').trim();

function formatarCnpj(cnpj) {
	return String(cnpj).replace(/^(\w{2})(\w{3})(\w{3})(\w{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

/** Dados do CNPJ no cadastro da Xkey, com os campos da empresa. */
async function consultarXkey(cnpj) {
	let resposta;
	let json = null;
	try {
		// O endereço da Xkey usa "&" (e não "?") antes do CNPJ, como o desktop chama
		resposta = await fetch(`${process.env.XKEY_CLIENTE_URL || URL_PADRAO}&cnpj=${encodeURIComponent(formatarCnpj(cnpj))}`, { headers: { Accept: 'application/json' }, timeout: TEMPO_LIMITE_MS });
		json = await resposta.json();
	} catch (erro) {
		console.error('Ativar empresa: falha ao consultar a MaestriaTech:', erro.message);
	}
	if (!resposta || !json || (!resposta.ok && resposta.status !== 404)) throw new ErroXkey('Não foi possível consultar o cadastro da MaestriaTech agora. Tente novamente em instantes.', 502);
	const semCadastro = resposta.status === 404 || /^(true|1)$/i.test(texto(json.erro)) || !texto(json.razao_social);
	if (semCadastro) throw new ErroXkey('CNPJ não encontrado no cadastro da MaestriaTech. Confira o número ou fale com o suporte.', 404);
	return Object.fromEntries(Object.entries(CAMPOS).map(([campo, origem]) => [campo, texto(json[origem])]));
}

/** Código IBGE do município pelo nome e pela UF (null quando não encontra um só). */
async function codigoIbge(cidade, uf) {
	if (!cidade || !uf) return null;
	const linhas = await principal.query(`SELECT m.CODIGO_IBGE codigo FROM ${bancoEmpresa.banco('publico')}.municipios m
		JOIN ${bancoEmpresa.banco('publico')}.estados e ON e.CODIGO = m.UF
		WHERE m.NOME = :cidade AND e.SIGLA = :uf LIMIT 2`, { replacements: { cidade, uf }, type: QueryTypes.SELECT });
	return linhas.length === 1 ? texto(linhas[0].codigo) : null;
}

const iguais = (campo, a, b) => (SO_DIGITOS.has(campo) ? digitos(a) === digitos(b) : texto(a) === texto(b));

/** Lado a lado: o que está na empresa e o que está na Xkey. Dado vazio na Xkey nunca substitui o da empresa. */
async function comparar(empresa) {
	const xkey = await consultarXkey(normalizarCnpj(empresa.cnpj));
	xkey.estado = xkey.estado.toUpperCase();
	xkey.cod_cidade_ibge = (await codigoIbge(xkey.cidade, xkey.estado)) || '';
	return [...Object.keys(CAMPOS), 'cod_cidade_ibge'].map((campo) => {
		const novo = xkey[campo].slice(0, EmpresaService.TAMANHOS[campo] || undefined);
		return { campo, rotulo: EmpresaService.ROTULOS[campo], atual: texto(empresa[campo]), xkey: novo, diferente: !!novo && !iguais(campo, empresa[campo], novo), cortado: novo !== xkey[campo] };
	});
}

/** Corpo da alteração com os campos escolhidos que mudam, a partir de uma nova consulta (nunca do que a tela mandou). */
async function alteracoes(empresa, escolhidos) {
	const pedidos = new Set(escolhidos);
	const mudancas = (await comparar(empresa)).filter((c) => c.diferente && pedidos.has(c.campo));
	return Object.fromEntries(mudancas.map((c) => [c.campo, c.xkey]));
}

module.exports = { ErroXkey, comparar, alteracoes, CAMPOS };
