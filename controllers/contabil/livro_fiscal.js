const helper = require('../../utils/helper.util');
const livro = require('../../services/contabil/livro_fiscal');
const termo = require('../../services/documentos/provedores/livro_fiscal');
const modelos = require('../../services/documentos/modelos');
const motor = require('../../services/documentos/motor');

/*
 * Contábil e Escrita > Livro fiscal: só a parte HTTP. O livro fica em services/contabil/livro_fiscal.js e os dados do
 * termo em services/documentos/provedores/livro_fiscal.js.
 *
 * Permissões (itens que o desktop já tinha no catálogo; o desktop não as conferia ao abrir as telas):
 *   069.01 Registros de entradas · 097.01 Registros de saídas · 067.01 Termo de abertura/encerramento.
 */

const RAIZ = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Livro Fiscal';
const PERMISSOES = {
	E: { codigo: '069.01', caminho: `${RAIZ} &gt; 069 - Registros de entradas &gt; Marcar Acessar (069.01)`, acao: 'emitir o livro de registro de entradas' },
	S: { codigo: '097.01', caminho: `${RAIZ} &gt; 097 - Registros de saídas &gt; Marcar Acessar (097.01)`, acao: 'emitir o livro de registro de saídas' },
	termo: { codigo: '067.01', caminho: `${RAIZ} &gt; 067 - Termo de Abertura/Encerramento &gt; Marcar Acessar (067.01)`, acao: 'emitir o termo de abertura/encerramento do livro fiscal' },
};

async function barrarSemPermissao(req, res, qual) {
	const p = PERMISSOES[qual];
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof livro.ErroLivro || erro instanceof termo.ErroTermo) {
		return res.status(422).json({ message: erro.message, erros: erro.erros });
	}
	if (erro instanceof modelos.ErroModelo && erro.tipo === 'nao_encontrado') return res.status(404).json({ message: erro.message });
	console.error(`Livro fiscal: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Livro do parâmetro da rota (E ou S); 404 para outro valor. */
function livroDaRota(req, res) {
	const l = String(req.params.livro || '').toUpperCase();
	if (livro.LIVROS[l]) return l;
	res.status(404).json({ message: 'Livro não encontrado: use E (entradas) ou S (saídas).' });
	return null;
}

/** GET /contabil_livro_fiscal/opcoes?livro=E|S (permissão do livro; sem livro, a de qualquer um dos dois) */
module.exports.opcoes = async function (req, res) {
	try {
		const l = String(req.query.livro || '').toUpperCase();
		if (livro.LIVROS[l]) {
			if (await barrarSemPermissao(req, res, l)) return;
		} else if (!(await helper.verificarPermissao('069.01', req.userId)) && !(await helper.verificarPermissao('097.01', req.userId))
			&& !(await helper.verificarPermissao('067.01', req.userId))) {
			if (await barrarSemPermissao(req, res, 'E')) return;
		}
		res.json(await livro.opcoes(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do livro fiscal');
	}
};

/** GET /contabil_livro_fiscal/series?filial= (qualquer uma das permissões do livro) */
module.exports.series = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao('069.01', req.userId)) && !(await helper.verificarPermissao('097.01', req.userId))) {
			if (await barrarSemPermissao(req, res, 'E')) return;
		}
		res.json(await livro.seriesDaEmpresa(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar as séries da empresa');
	}
};

/** GET /contabil_livro_fiscal/livro/:livro (E ou S) */
module.exports.livro = async function (req, res) {
	try {
		const l = livroDaRota(req, res);
		if (!l) return;
		if (await barrarSemPermissao(req, res, l)) return;
		res.json(await livro.consultar(req, l, req.query));
	} catch (erro) {
		responderErro(res, erro, 'montar o livro fiscal');
	}
};

/**
 * GET /contabil_livro_fiscal/termo?filial=&livro=E|S&tipo=A|E&numero=&folhas=&modelo=&data=&documento=
 * — o termo pronto (HTML completo para o Dompdf). Texto: o modelo escolhido (documento) ou o padrão do tipo
 * termo_livro_fiscal liberado na empresa; sem ele, o texto do SAX desktop da empresa; sem este, o texto padrão.
 */
module.exports.termo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'termo')) return;
		const valores = await termo.lerValores(req, req.query);
		const dados = await termo.dados(valores);
		const disponiveis = await modelos.disponiveis(req, termo.TIPO, valores.filial);
		let modelo = null;
		let origem = 'web';
		if (req.query.documento || disponiveis.length) modelo = await modelos.escolher(req, termo.TIPO, valores.filial, req.query.documento);
		if (!modelo) {
			modelo = await termo.modeloDoDesktop(valores.filial);
			origem = 'desktop';
		}
		if (!modelo) {
			modelo = termo.MODELO_PADRAO;
			origem = 'padrao';
		}
		const titulo = `Termo de ${dados.termo.tipo_minusculo} - livro de ${dados.termo.livro_minusculo} nº ${valores.numero}`;
		const montado = motor.montar(modelo, termo.TIPO, dados, titulo);
		res.json({
			html: montado.html,
			orientacao: montado.orientacao,
			titulo,
			nome_arquivo: `termo-${dados.termo.tipo_minusculo}-${dados.termo.livro_minusculo.normalize('NFD').replace(/[̀-ͯ]/g, '')}-${valores.numero}`,
			origem,
			modelo: origem === 'web' ? { codigo: modelo.codigo, descricao: modelo.descricao } : { codigo: null, descricao: modelo.descricao },
			modelos: disponiveis.map((m) => ({ codigo: m.codigo, descricao: m.descricao, padrao: m.padrao, filial: m.filial })),
		});
	} catch (erro) {
		responderErro(res, erro, 'montar o termo do livro fiscal');
	}
};

/** GET /contabil_livro_fiscal/termo/modelos?filial= — modelos do termo que o usuário pode usar na empresa. */
module.exports.termoModelos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'termo')) return;
		const lista = await modelos.disponiveis(req, termo.TIPO, Number(req.query.filial) || 0);
		res.json({ data: lista.map((m) => ({ codigo: m.codigo, descricao: m.descricao, padrao: m.padrao, filial: m.filial, empresa_nome: m.empresa_nome })) });
	} catch (erro) {
		responderErro(res, erro, 'carregar os modelos do termo');
	}
};

module.exports._interno = { PERMISSOES };
