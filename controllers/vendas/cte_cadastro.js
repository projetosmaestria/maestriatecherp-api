const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { statusDoErro, MENSAGEM_OCUPADO, bancoOcupado } = require('../../utils/erro_banco');
const b = require('../../services/financeiro/baixa/banco');
const cadastro = require('../../services/vendas/cte_cadastro');
const { empresas } = require('../../services/vendas/mdfe_cadastro/consulta');
const notasSaida = require('../financeiro/faturamento_acoes');

/*
 * Cadastro de CT-e (SAX desktop: u_cadastroCTE.pas): só a parte HTTP (permissão, empresas do usuário, resposta e
 * auditoria). As regras ficam em services/vendas/cte_cadastro/.
 * Permissão: visualizar 033.01 (a da Consulta CT-e), incluir 1065.01 e alterar 1065.02. As leituras de apoio do formulário
 * aceitam quem pode incluir ou alterar.
 */

const { consulta, gravacao, lote, loteNotas, tabelas: t } = cadastro;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento';

/** Responde 403 quando o usuário não tem nenhuma das permissões (nomes de t.PERMISSOES). */
async function barrarSemPermissao(req, res, nomes, acao) {
	for (const nome of nomes) if (await helper.verificarPermissao(t.PERMISSOES[nome].codigo, req.userId)) return false;
	const p = t.PERMISSOES[nomes[0]];
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.grupo} &gt; Marcar ${p.funcao}</small>`,
		permissao: p.codigo,
	});
	return true;
}

function responderErro(res, erro, contexto) {
	if (erro && erro.status && erro.status < 500) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	if (bancoOcupado(erro)) return res.status(503).json({ message: MENSAGEM_OCUPADO });
	console.error(`CT-e (cadastro): erro ao ${contexto}:`, erro);
	return res.status(statusDoErro(erro)).json({ message: `Erro ao ${contexto}.` });
}

const filialLiberadaDe = (req) => (filial) => filiais.liberada(req, filial);
const numero = (v) => (/^\d{1,10}$/.test(String(v ?? '')) ? Number(v) : 0);
const real = (v) => numero(helper.verificarDecodificarPk(v === undefined || v === null ? '' : String(v)));

/** Embrulha cada rota: confere a permissão e responde o erro padronizado. */
const rota = (permissoes, acao, contexto, fn) => async (req, res) => {
	try {
		if (await barrarSemPermissao(req, res, permissoes, acao)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};
const empresaPorCodigo = (filial) => empresas(` AND e.FILIAL = ${Number(filial) || 0}`);
const APOIO = ['incluir', 'alterar'];

async function exigirFilial(req, filial) {
	if (!filial || !(await filiais.liberada(req, filial))) throw new consulta.ErroCadastroCte(404, 'Empresa não encontrada ou não liberada para você.');
}

// Quem só consulta também precisa das listas para ver o CT-e na tela
module.exports.opcoes = rota([...APOIO, 'consultar'], 'cadastrar CT-e', 'carregar as opções do CT-e', async (req, res) => {
	const [u] = await b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: Number(req.userId) || 0 });
	res.json(await consulta.opcoes({ condicaoEmpresas: await filiais.condicao(req, 'e.FILIAL'), usuario: u ? { codigo: Number(u.codigo), nome: u.nome } : null }));
});

module.exports.empresa = rota(APOIO, 'cadastrar CT-e', 'carregar os dados da empresa', async (req, res) => {
	const filial = numero(req.params.filial);
	await exigirFilial(req, filial);
	res.json(await consulta.empresa(filial, { req, transacaoAtual: numero(req.query.transacao) }));
});

module.exports.municipios = rota(APOIO, 'cadastrar CT-e', 'carregar as cidades', async (req, res) => {
	res.json(await consulta.municipios(req.query.uf));
});

module.exports.cfops = rota(APOIO, 'cadastrar CT-e', 'carregar os CFOP', async (req, res) => {
	const filial = numero(req.query.filial);
	await exigirFilial(req, filial);
	const uf = (v) => String(v || '').trim().toUpperCase();
	res.json(await consulta.cfops({ filial, transacao: numero(req.query.transacao), ufInicio: uf(req.query.inicio), ufFim: uf(req.query.fim) }));
});

module.exports.parte = rota(APOIO, 'cadastrar CT-e', 'carregar o cadastro', async (req, res) => {
	const { tipo } = req.params;
	if (!['cliente', 'fornecedor'].includes(tipo)) return res.status(422).json({ message: 'Tipo inválido: use cliente ou fornecedor.' });
	return res.json(await consulta.parte(tipo, real(req.params.codigo)));
});

module.exports.nota = rota(APOIO, 'cadastrar CT-e', 'carregar a nota', async (req, res) => {
	const codigo = real(req.params.codigo);
	const nota = await consulta.nota(codigo, { filialLiberada: filialLiberadaDe(req) });
	const usada = (await loteNotas.ctesDasNotas([codigo])).get(codigo);
	if (usada && usada.codigo !== numero(req.query.cte)) nota.avisos.push(`A nota ${nota.documento.numero} já está no CT-e nº ${usada.numero}.`);
	res.json(nota);
});

module.exports.xml = rota(APOIO, 'cadastrar CT-e', 'ler o XML', async (req, res) => {
	const conteudo = String((req.body && req.body.xml) || '');
	if (!conteudo.trim()) return res.status(422).json({ message: 'Escolha o arquivo XML da NF-e ou do CT-e anterior.' });
	return res.json(await consulta.xml(conteudo, { servico: req.body.servico }));
});

module.exports.origem = rota(APOIO, 'cadastrar CT-e', 'carregar o CT-e de origem', async (req, res) => {
	res.json(await consulta.origem(String(req.query.tipo || ''), real(req.params.codigo), { filialLiberada: filialLiberadaDe(req), menos: numero(req.query.cte) }));
});

module.exports.parcelas = rota(APOIO, 'cadastrar CT-e', 'gerar as parcelas', async (req, res) => {
	const c = req.body || {};
	res.json(await consulta.parcelas({ total: c.total, base: c.base, forma: numero(c.forma), quantidade: numero(c.quantidade) || 1, dias: numero(c.dias), intervalo: numero(c.intervalo), tipo: numero(c.tipo) }));
});

// Códigos que a tela recebe das buscas podem vir codificados
function decodificarCorpo(body) {
	const c = body && typeof body === 'object' ? { ...body } : {};
	for (const campo of ['remetente', 'destinatario', 'expedidor', 'recebedor', 'vendedor', 'motorista', 'veiculo', 'referencia']) c[campo] = real(c[campo]);
	if (c.tomador && typeof c.tomador === 'object') c.tomador = { ...c.tomador, cliente: real(c.tomador.cliente) };
	const lista = (v, campo) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? { ...x, [campo]: real(x[campo]) } : x)) : v);
	c.servicos = lista(c.servicos, 'servico');
	c.documentos = lista(c.documentos, 'nota');
	return c;
}

module.exports.impostos = rota(APOIO, 'cadastrar CT-e', 'calcular os impostos', async (req, res) => {
	const corpo = decodificarCorpo(req.body);
	if (numero(corpo.filial)) await exigirFilial(req, numero(corpo.filial));
	res.json(await gravacao.calcularImpostos(corpo));
});

module.exports.edicao = rota(['consultar', 'alterar'], 'consultar CT-e', 'carregar o CT-e', async (req, res) => {
	const r = await consulta.paraEdicao(numero(req.params.id), { filialLiberada: filialLiberadaDe(req) });
	const [emp] = await empresaPorCodigo(r.filial);
	res.json({ ...r, empresa_texto: emp ? emp.texto : String(r.filial) });
});

async function lerParaLog(codigo) {
	try {
		const c = await consulta.paraEdicao(codigo, { filialLiberada: async () => true });
		const [emp] = await empresaPorCodigo(c.filial);
		return { c, resumo: cadastro.auditoria.resumo(c, { empresa: emp ? emp.texto : '' }) };
	} catch (erro) {
		console.error('CT-e (cadastro): erro ao ler para o log:', erro.message);
		return null;
	}
}

async function gravar(req, res, id, salvar = (ctx) => gravacao.salvar(decodificarCorpo(req.body), { ...ctx, id })) {
	const antes = id === null ? null : await lerParaLog(id);
	const r = await salvar({ req, filialLiberada: filialLiberadaDe(req) });
	const depois = await lerParaLog(r.codigo);
	if (depois) {
		await auditoria.registrar(req, {
			tabela: 'cad_cte', entidade: 'CT-e', registroId: r.codigo, acao: id === null ? 'I' : 'A', descricao: `${depois.c.serie_texto} nº ${r.numero}`,
			antes: antes ? antes.resumo : undefined, depois: depois.resumo, rotulos: cadastro.auditoria.ROTULOS,
		});
	}
	const financeiro = r.titulos.length ? ` ${r.titulos.length === 1 ? 'Foi gerado 1 recebimento' : `Foram gerados ${r.titulos.length} recebimentos`}.` : '';
	res.status(id === null ? 201 : 200).json({
		codigo: r.codigo, numero: r.numero, titulos: r.titulos, avisos: r.avisos,
		message: `CT-e nº ${r.numero} ${id === null ? 'gravado' : 'alterado'}.${financeiro} Transmita pela Consulta CT-e.`,
	});
}

module.exports.create = rota(['incluir'], 'incluir CT-e', 'gravar o CT-e', (req, res) => gravar(req, res, null));
module.exports.update = rota(['alterar'], 'alterar CT-e', 'alterar o CT-e', (req, res) => gravar(req, res, numero(req.params.id)));

/* ---------- CT-e em lote a partir das notas de saída ---------- */

const visiveisDe = (req) => (codigos) => notasSaida.visiveis(req, codigos);

function decodificarLote(body) {
	const c = body && typeof body === 'object' ? { ...body } : {};
	const config = c.config && typeof c.config === 'object' ? { ...c.config } : {};
	for (const campo of ['vendedor', 'motorista', 'veiculo']) config[campo] = real(config[campo]);
	if (config.tomador && typeof config.tomador === 'object') config.tomador = { ...config.tomador, cliente: real(config.tomador.cliente) };
	return { ...c, config, notas: Array.isArray(c.notas) ? c.notas.map(real) : [] };
}

module.exports.loteOpcoes = rota(['incluir'], 'incluir CT-e', 'carregar as opções do lote', async (req, res) => {
	const lista = (mapa) => t.opcoes(mapa);
	res.json({ fretes: lista(lote.FRETES_LOTE), pagadores: lista(lote.PAPEIS), limite: lote.LIMITE_NOTAS });
});

module.exports.loteNotas = rota(['incluir'], 'incluir CT-e', 'listar as notas', async (req, res) => {
	const q = req.query;
	res.json(await loteNotas.notas({
		condicao: await notasSaida.condicao(req, 'nf'), filial: numero(q.filial), de: q.de, ate: q.ate, texto: q.texto, com_cte: q.com_cte === 'S', offset: numero(q.offset), limit: numero(q.limit),
	}));
});

module.exports.loteConferir = rota(['incluir'], 'incluir CT-e', 'conferir o lote', async (req, res) => {
	res.json(await loteNotas.conferir(decodificarLote(req.body), { req, filialLiberada: filialLiberadaDe(req), visiveis: visiveisDe(req) }));
});

module.exports.loteGerar = rota(['incluir'], 'incluir CT-e', 'gerar o CT-e', (req, res) => gravar(req, res, null,
	(ctx) => loteNotas.gerar(decodificarLote(req.body), { ...ctx, visiveis: visiveisDe(req) })));
