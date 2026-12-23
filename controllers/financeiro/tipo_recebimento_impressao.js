const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const textoBoleto = require('../../services/financeiro/cobranca/texto_boleto');

/*
 * Tipos de recebimento > Configuração de impressão de cobrança (ConfigBoleto.pas do SAX desktop): modelo da impressão e o
 * texto livre do recibo do pagador, nos mesmos campos de tip_rece que o desktop lê e grava.
 */

// Cadastros > Colaboradores > Configurar Permissões > Aba Financeiro > Cadastros > 101 - Tipos de pagamento/recebimento
const PERMISSAO = '101.06';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 101 - Tipos de pagamento/recebimento';

const MODELOS = { RECEBIMENTO: 'Boleto com os dados do recebimento', FATURAMENTO: 'Boleto com os dados do faturamento', MATRICIAL: 'Matricial (impressa só pelo MaestriaTech desktop)' };
const ORDENS = { I: 'Item', C: 'Código', B: 'Código de barras / nº do fabricante', R: 'Referência / nº original', D: 'Descrição' };
const TAMANHOS = { O: 'Oitavo', S: 'Sexto' };
const LIMITE_TEXTO = 60000;
const ROTULOS = {
	impressao_modelo: 'Modelo da impressão de cobrança', impressao_texto: 'Texto da impressão de cobrança', impressao_ordem: 'Ordem dos produtos na impressão',
	impressao_local: 'Local de impressão', impressao_tamanho: 'Espaçamento das linhas', impressao_condensado: 'Letra condensada', impressao_negrito: 'Letra em negrito',
};

const FIN = () => bancoEmpresa.banco('financeiro');
const t = (v) => String(v === undefined || v === null ? '' : v).trim();

function semPermissao(res) {
	return res.status(403).json({ 
		message: `Você não tem permissão para configurar a impressão de cobrança.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Configurar documento (101.06)</small>`,
	});
}

/** Tipo de recebimento de uma empresa liberada ao usuário (null quando não existe ou não pode ver). */
async function ler(req) {
	const codigo = parseInt(helper.verificarDecodificarPk(req.params.id), 10) || 0;
	if (codigo <= 0) return null;
	const visivel = await filiais.condicao(req, 'FILIAL');
	const [tipo] = await db_financeiro.query(`SELECT CODIGO codigo, TRIM(NOME) nome, COBRANCA cobranca, TIPO_IMPR tipo_impr, TIPO_IMPRESSAO_ACBR tipo_impressao_acbr, TRIM(LOCAL_IMPRESSAO) local_impressao,
		SEXTO_OITAVO sexto_oitavo, CONDENSADO condensado, NEGRITO negrito, ORDEM_PROD ordem_prod, CONFIGURACAO configuracao
		FROM ${FIN()}.tip_rece WHERE CODIGO = :codigo${visivel}`, { type: QueryTypes.SELECT, replacements: { codigo } });
	return tipo || null;
}

const configuracao = (tipo) => ({
	modelo: textoBoleto.modeloDe(tipo), texto: textoBoleto.limpar(tipo.configuracao), ordem_prod: ORDENS[tipo.ordem_prod] ? tipo.ordem_prod : 'I',
	local_impressao: t(tipo.local_impressao), sexto_oitavo: tipo.sexto_oitavo === 'S' ? 'S' : 'O', condensado: tipo.condensado === 'S' ? 'S' : 'N', negrito: tipo.negrito === 'S' ? 'S' : 'N',
});
const paraLog = (c) => ({
	impressao_modelo: MODELOS[c.modelo], impressao_texto: c.texto, impressao_ordem: ORDENS[c.ordem_prod], impressao_local: c.local_impressao,
	impressao_tamanho: TAMANHOS[c.sexto_oitavo], impressao_condensado: c.condensado === 'S' ? 'Sim' : 'Não', impressao_negrito: c.negrito === 'S' ? 'Sim' : 'Não',
});

/** Confere o que veio da tela: { dados, problemas }. Campo que não veio fica como está. */
function conferir(corpo, atual) {
	const problemas = [];
	const dados = { ...atual };
	const escolher = (campo, opcoes, rotulo) => {
		if (corpo[campo] === undefined) return;
		if (!Object.prototype.hasOwnProperty.call(opcoes, String(corpo[campo]))) problemas.push(`${rotulo}: opção inválida`);
		else dados[campo] = String(corpo[campo]);
	};
	escolher('modelo', MODELOS, 'Modelo da impressão');
	escolher('ordem_prod', ORDENS, 'Ordem dos produtos');
	escolher('sexto_oitavo', TAMANHOS, 'Espaçamento das linhas');
	escolher('condensado', { S: 1, N: 1 }, 'Letra condensada');
	escolher('negrito', { S: 1, N: 1 }, 'Letra em negrito');
	if (corpo.local_impressao !== undefined) dados.local_impressao = t(corpo.local_impressao);
	if (corpo.texto !== undefined) dados.texto = textoBoleto.limpar(corpo.texto);
	if (dados.local_impressao.length > 255) problemas.push('Local de impressão: até 255 caracteres');
	if (dados.modelo === 'MATRICIAL' && !dados.local_impressao) problemas.push('Informe o local de impressão da matricial');
	if (dados.texto.length > LIMITE_TEXTO) problemas.push(`Texto: até ${LIMITE_TEXTO.toLocaleString('pt-BR')} caracteres`);
	const invalidos = textoBoleto.caracteresInvalidos(dados.texto + dados.local_impressao);
	if (invalidos.length) problemas.push(`Estes caracteres não podem ser gravados: ${invalidos.slice(0, 10).join(' ')}`);
	return { dados, problemas };
}

/** TIPO_IMPR e TIPO_IMPRESSAO_ACBR do modelo. Quem ainda usa o boleto antigo do desktop (B/F) continua nele. */
function gravacaoDoModelo(modelo, tipo) {
	if (modelo === 'MATRICIAL') return { TIPO_IMPR: 'P' };
	if (tipo.tipo_impr === 'B' || tipo.tipo_impr === 'F') return { TIPO_IMPR: modelo === 'FATURAMENTO' ? 'F' : 'B' };
	return { TIPO_IMPR: 'A', TIPO_IMPRESSAO_ACBR: modelo };
}

function resposta(tipo) {
	const c = configuracao(tipo);
	return {
		codigo: tipo.codigo, nome: tipo.nome, cobranca: tipo.cobranca === 'S' ? 'S' : 'N', configuracao: c,
		modelos: MODELOS, ordens: ORDENS, tamanhos: TAMANHOS,
		variaveis: { RECEBIMENTO: textoBoleto.variaveis('RECEBIMENTO'), FATURAMENTO: textoBoleto.variaveis('FATURAMENTO') },
	};
}

const falhou = (res, erro) => { console.log(erro); return res.status(500).send({ erro: erro.message || erro }); };
const naoEncontrado = (res) => res.status(404).json({ message: 'Tipo de pagamento/recebimento não encontrado.' });

module.exports.read = async function (req, res) {
	try {
		if (!await helper.verificarPermissao(PERMISSAO, req.userId)) return semPermissao(res);
		const tipo = await ler(req);
		return tipo ? res.json(resposta(tipo)) : naoEncontrado(res);
	} catch (erro) {
		return falhou(res, erro);
	}
};

module.exports.previa = async function (req, res) {
	try {
		if (!await helper.verificarPermissao(PERMISSAO, req.userId)) return semPermissao(res);
		const tipo = await ler(req);
		if (!tipo) return naoEncontrado(res);
		const { dados, problemas } = conferir({ local_impressao: '-', modelo: (req.body || {}).modelo, texto: (req.body || {}).texto }, configuracao(tipo));
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });
		return res.json(textoBoleto.previa(dados.modelo, dados.texto));
	} catch (erro) {
		return falhou(res, erro);
	}
};

module.exports.update = async function (req, res) {
	try {
		if (!await helper.verificarPermissao(PERMISSAO, req.userId)) return semPermissao(res);
		const tipo = await ler(req);
		if (!tipo) return naoEncontrado(res);
		const antes = configuracao(tipo);
		const { dados, problemas } = conferir(req.body || {}, antes);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

		const gravar = {
			...gravacaoDoModelo(dados.modelo, tipo), ORDEM_PROD: dados.ordem_prod, LOCAL_IMPRESSAO: dados.local_impressao, SEXTO_OITAVO: dados.sexto_oitavo,
			CONDENSADO: dados.condensado, NEGRITO: dados.negrito,
			// Quebra de linha do Windows, como o desktop grava
			CONFIGURACAO: dados.texto.replace(/\n/g, '\r\n'),
		};
		await db_financeiro.query(`UPDATE ${FIN()}.tip_rece SET ${Object.keys(gravar).map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo`,
			{ type: QueryTypes.UPDATE, replacements: { ...gravar, codigo: tipo.codigo } });
		const depois = await ler(req);
		await auditoria.registrar(req, {
			tabela: 'tip_rece', entidade: 'Tipo de pagamento/recebimento', rotulos: ROTULOS, registroId: tipo.codigo, acao: 'A',
			antes: paraLog(antes), depois: paraLog(configuracao(depois)), descricao: tipo.nome,
		});
		return res.json(resposta(depois));
	} catch (erro) {
		return falhou(res, erro);
	}
};

module.exports.regras = { configuracao, conferir, gravacaoDoModelo };
