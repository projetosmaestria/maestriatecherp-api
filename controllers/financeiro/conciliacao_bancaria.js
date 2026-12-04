const formidable = require('formidable');
const fs = require('fs');
const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const b = require('../../services/financeiro/baixa/banco');
const acesso = require('../../services/financeiro/conciliacao/acesso');
const conciliacao = require('../../services/financeiro/conciliacao');
const extrato = require('../../services/financeiro/conciliacao/extrato');
const listagem = require('../../services/financeiro/conciliacao/listagem');
const resumo = require('../../services/financeiro/conciliacao/resumo');
const sugestao = require('../../services/financeiro/conciliacao/sugestao');
const regras = require('../../services/financeiro/conciliacao/regras');
const saldos = require('../../services/financeiro/conciliacao/saldos');
const openFinance = require('../../services/financeiro/open_finance_service');
const filtrosConc = require('./conciliacao_bancaria_filtros');

/*
 * Financeiro > Conciliação bancária (SAX Web): uma tela com as abas Extrato (OFX e Open Finance) e Lançamentos.
 * Regras e gravações em services/financeiro/conciliacao/ (sobre o serviço único de baixa). Permissões do desktop
 * (permissoes_funcoes), conferidas aqui e de novo no serviço para as que dependem do conteúdo do lote:
 *   120 - Movimentação - Lançamentos: .01 consultar, .02 importar OFX / sincronizar / lançamento direto, .03 alterar plano,
 *         .04 excluir lançamento direto, .05 relatórios (exportação, no front), .06 conciliar / ignorar / escolher sugestão,
 *         .07 desconciliar, .08 detalhes da baixa, .09 origem, .10 conciliar em data diferente de hoje (aba Lançamentos),
 *         .12 meses anteriores ao atual, .13 alterar documento
 *   122.03 Contas movimento - Alterar: cadastro das regras de texto ("Textos padrão")
 *   Aba Saldos (decisão 9 de docs/conciliacao_bancaria/02_aba_saldos.md): 120.01 ver, 120.05 exportar (no front), 120.02 informar
 *   saldo à mão e buscar o saldo no Open Finance, 120.04 excluir saldo informado à mão, 131.01 recalcular (rota /recalculo/contas)
 *   102.08/115.07 baixar, 102.09/115.08 estornar, 102.02/115.02 título novo, 102.22 juros, 102.25 desconto,
 *   115.15 pagamento sem aprovação, 125.01 transferências.
 * Visibilidade: só as contas liberadas ao colaborador (conta_vendedor, como o desktop) das empresas liberadas a ele.
 */

const PRI = () => bancoEmpresa.banco('principal');

/** Mensagem de permissão com o caminho do catálogo (permissoes_funcoes). */
async function avisoPermissao(codigo) {
	const [p] = await db_principal.query(`SELECT ITEM_NOME AS item, ITEM AS funcao FROM ${PRI()}.permissoes_funcoes WHERE ITEM_IDX = :c LIMIT 1`, { replacements: { c: codigo }, type: QueryTypes.SELECT }).catch(() => []);
	const caminho = p ? `${String(p.item).trim()} &gt; Marcar ${String(p.funcao).trim()} (${codigo})` : `Permissão ${codigo}`;
	return `Você não tem a permissão ${codigo}${p ? ` (${String(p.funcao).trim()})` : ''} necessária para esta ação.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${caminho}</small>`;
}

async function exigir(req, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return;
	throw new b.ErroBaixa(403, await avisoPermissao(codigo), { permissao: codigo });
}

function responderErro(res, erro, contexto) {
	if (erro instanceof b.ErroBaixa || erro instanceof extrato.ErroExtrato || erro instanceof openFinance.ErroOpenFinance) {
		return res.status(erro.status || 422).json({ success: false, message: erro.message, ...(erro.detalhes || {}), ...(erro.precisa_conta ? { precisa_conta: true } : {}) });
	}
	if (erro instanceof saldos.ErroSaldos) return res.status(erro.status).json({ success: false, message: erro.message, erros: [erro.message] });
	if (erro instanceof ErroFiltro) return res.status(422).json({ success: false, message: erro.message, erros: [erro.message] });
	console.error(`Conciliação bancária (${contexto}):`, erro);
	return res.status(500).json({ success: false, message: `Não foi possível ${contexto} agora. Tente de novo.` });
}

/** Contexto para o serviço: contas permitidas, empresas liberadas e a conferência de permissões. */
async function contexto(req) {
	const lista = await filiais.permitidas(req);
	return {
		usuario: Number(req.userId) || 0,
		contas: await acesso.contas(req),
		filiais: lista,
		filialLiberada: (f) => filiais.liberada(req, f),
		exigir: (codigo) => exigir(req, codigo),
	};
}

async function registrarLogs(req, logs) {
	for (const l of logs || []) await auditoria.registrar(req, l);
}

/** Wrapper: confere a permissão, chama a rotina e trata os erros. */
const rota = (codigo, contextoTexto, fn) => async (req, res) => {
	try {
		if (codigo) await exigir(req, codigo);
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contextoTexto);
	}
};

async function contaDaRequisicao(req, valor) {
	const codigo = Number(valor) || 0;
	if (!codigo) throw new b.ErroBaixa(422, 'Escolha a conta.');
	const conta = await acesso.conta(req, codigo);
	if (!conta) throw new b.ErroBaixa(403, 'Esta conta não está liberada para você (contas do colaborador e liberação de filial).');
	return conta;
}

module.exports.contas = rota('120.01', 'carregar as contas', async (req, res) => {
	const lista = await acesso.contas(req);
	const ids = lista.map((c) => c.codigo);
	// Pendências por conta, com a data da primeira e da última linha pendente (a tela abre a conta nesse período, para o
	// usuário continuar de onde parou)
	const pend = ids.length ? await b.consultar(`SELECT COALESCE(l.CT_MOVTO_ID, tb.CT_MOVTO_ID) AS conta, COUNT(*) AS pendentes,
		DATE_FORMAT(MIN(l.DATA), '%Y-%m-%d') AS desde, DATE_FORMAT(MAX(l.DATA), '%Y-%m-%d') AS ate
		FROM ${b.PUB()}.cad_extratobanco_linhas l LEFT JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = l.CAD_EXTRATOBANCO_ID
		WHERE IFNULL(l.CONCILIADO, 'N') <> 'S' AND IFNULL(l.IGNORADA, 'N') <> 'S' AND COALESCE(l.CT_MOVTO_ID, tb.CT_MOVTO_ID) IN (:ids) GROUP BY 1`, { ids }) : [];
	const mapa = new Map(pend.map((p) => [Number(p.conta), Number(p.pendentes)]));
	const periodoPendente = new Map(pend.map((p) => [Number(p.conta), { desde: p.desde, ate: p.ate }]));
	// Período da última sincronização do Open Finance de cada conta (importação com origem F): depois de sincronizar, a
	// tela lista exatamente o que foi trazido
	const ultimasSinc = ids.length ? await b.consultar(`SELECT tb.CT_MOVTO_ID AS conta, DATE_FORMAT(tb.DATA_INICIO, '%Y-%m-%d') AS inicio, DATE_FORMAT(tb.DATA_FINAL, '%Y-%m-%d') AS fim
		FROM ${b.PUB()}.cad_extratobanco_tabela tb
		JOIN (SELECT CT_MOVTO_ID, MAX(CODIGO) AS ultimo FROM ${b.PUB()}.cad_extratobanco_tabela WHERE ORIGEM = 'F' AND CT_MOVTO_ID IN (:ids) GROUP BY CT_MOVTO_ID) u ON u.ultimo = tb.CODIGO`, { ids })
		.catch(() => []) : [];
	const periodoSinc = new Map(ultimasSinc.map((s) => [Number(s.conta), { inicio: s.inicio, fim: s.fim }]));
	const cfg = openFinance.configuracao();
	// Abrir a tela não chama a TecnoSpeed: só as rotinas automáticas chamam (o botão "Sincronizar" traz o que elas
	// gravaram). A tela mostra quando é a próxima sincronização automática.
	const proximaAutomatica = cfg.configurado ? openFinance.proximaAutomatica().iso : null;
	// Empresas liberadas ao usuário (com o nome, para o título novo) e o módulo de projetos do cliente: como no contas a
	// pagar do desktop (CADPAGAR.pas, VerificaEmpresas_liberacao('PROJETO')), projeto e atividade só aparecem com ele
	const liberadas = await filiais.permitidas(req);
	const empresas = await b.consultar(`SELECT FILIAL AS codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) AS nome
		FROM ${PRI()}.empresas WHERE IFNULL(ATIVO, 'S') <> 'N' ${liberadas === null ? '' : (liberadas.length ? `AND FILIAL IN (${liberadas.map(Number).join(',')})` : 'AND 1 = 0')} ORDER BY FILIAL`)
		.catch(() => []);
	const projetos = await require('../../utils/modulos_cliente').ativo('projeto').catch(() => false);
	res.json({
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), nome: String(e.nome || '').trim() })),
		projetos,
		contas: lista.map((c) => ({ ...c, pendentes: mapa.get(Number(c.codigo)) || 0, pendentes_periodo: periodoPendente.get(Number(c.codigo)) || null,
			of_periodo: periodoSinc.get(Number(c.codigo)) || null, of_proxima_automatica: Number(c.open_finance) === 1 ? proximaAutomatica : null })),
		open_finance: { configurado: cfg.configurado, simulado: cfg.simulado },
		aviso: lista.length ? '' : 'Nenhuma conta liberada para você. Peça a liberação das contas em Colaboradores (contas do colaborador) e das empresas em Liberação de filial.',
	});
});

module.exports.extrato = rota('120.01', 'carregar o extrato', async (req, res) => {
	const conta = await contaDaRequisicao(req, req.query.conta);
	// Linhas cujo título já foi baixado e conciliado fora daqui (desktop, cartões, aba Lançamentos) passam a "Conciliadas"
	// ao abrir a conta; período da tela (sem datas, os últimos 120 dias). Falha aqui não impede a lista.
	const dataOk = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d) : null);
	const fimRec = dataOk(req.query.data_final) || b.agora().data;
	const iniRec = dataOk(req.query.data_inicial) || sugestao.somaDias(fimRec, -120);
	await b.emTransacao(null, (t) => sugestao.reconhecerNoPeriodo(t, { conta: conta.codigo, inicio: iniRec, fim: fimRec }))
		.catch((e) => console.error('[Conciliação] reconhecer linhas já conciliadas:', e.message));
	res.json({ conta, ...(await listagem.extrato(conta, req.query)) });
});

module.exports.lancamentos = rota('120.01', 'carregar os lançamentos', async (req, res) => {
	const conta = await contaDaRequisicao(req, req.query.conta);
	res.json({ conta, ...(await listagem.lancamentos(conta, req.query)) });
});

module.exports.filtrosExtrato = (req, res) => filtrosConc.catalogoExtrato(req, res);
module.exports.filtrosLancamentos = (req, res) => filtrosConc.catalogoLancamentos(req, res);

module.exports.linha = rota('120.01', 'carregar a linha', async (req, res) => {
	// Sem a conta (link do Log de usuário): a conta é a da própria linha, se estiver liberada
	let codigoConta = req.query.conta;
	if (!codigoConta) {
		const [x] = await b.consultar(`SELECT COALESCE(l.CT_MOVTO_ID, tb.CT_MOVTO_ID) AS conta FROM ${b.PUB()}.cad_extratobanco_linhas l
			LEFT JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = l.CAD_EXTRATOBANCO_ID WHERE l.CODIGO = :id`, { id: Number(req.params.id) || 0 });
		if (!x) return res.status(404).json({ message: 'Linha do extrato não encontrada.' });
		codigoConta = x.conta;
	}
	const conta = await contaDaRequisicao(req, codigoConta);
	const r = await listagem.extrato(conta, { situacao: 'todas', linha: req.params.id, limit: 1 });
	const l = r.data[0];
	if (!l) return res.status(404).json({ message: 'Linha não encontrada nesta conta.' });
	res.json({ ...l, conta });
});

/** Um lançamento (com a conta), para abrir a tela no registro pelo link do Log de usuário. */
module.exports.lancamento = rota('120.01', 'carregar o lançamento', async (req, res) => {
	const [mv] = await b.consultar(`SELECT CODIGO AS codigo, CONTA AS conta, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data_mvto, CONCILIADO AS conciliado
		FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id`, { id: Number(req.params.id) || 0 });
	if (!mv) return res.status(404).json({ message: 'Lançamento não encontrado (pode ter sido excluído).' });
	const conta = await contaDaRequisicao(req, mv.conta);
	res.json({ ...mv, conta });
});

/**
 * Prévia do lançamento (painel lateral): mesma permissão da tela (120.01); títulos e origem só com 120.08 / 120.09 —
 * sem elas o bloco volta bloqueado, com a mensagem do caminho da permissão.
 */
module.exports.resumoLancamento = rota('120.01', 'carregar a prévia do lançamento', async (req, res) => {
	const [mv] = await b.consultar(`SELECT CONTA AS conta FROM ${b.FIN()}.mv_conta WHERE CODIGO = :id`, { id: Number(req.params.id) || 0 });
	if (!mv) return res.status(404).json({ message: 'Lançamento não encontrado (pode ter sido excluído).' });
	const conta = await contaDaRequisicao(req, mv.conta);
	const aviso = async (codigo) => ((await helper.verificarPermissao(codigo, req.userId)) ? '' : avisoPermissao(codigo));
	const permissoes = { detalhes: await aviso('120.08'), origem: await aviso('120.09') };
	const r = await resumo.lancamento(await contexto(req), conta, Number(req.params.id), permissoes);
	if (!r) return res.status(404).json({ message: 'Lançamento não encontrado nesta conta.' });
	res.json(r);
});

/** Prévia da linha do extrato: a linha, a importação de onde veio e, nas pendentes, outros pares com o mesmo valor. */
module.exports.resumoLinha = rota('120.01', 'carregar a prévia da linha', async (req, res) => {
	const [x] = await b.consultar(`SELECT COALESCE(l.CT_MOVTO_ID, tb.CT_MOVTO_ID) AS conta FROM ${b.PUB()}.cad_extratobanco_linhas l
		LEFT JOIN ${b.PUB()}.cad_extratobanco_tabela tb ON tb.CODIGO = l.CAD_EXTRATOBANCO_ID WHERE l.CODIGO = :id`, { id: Number(req.params.id) || 0 });
	if (!x) return res.status(404).json({ message: 'Linha do extrato não encontrada.' });
	const conta = await contaDaRequisicao(req, x.conta);
	const r = await resumo.linha(conta, Number(req.params.id), await filiais.condicao(req, 't.FILIAL'));
	if (!r) return res.status(404).json({ message: 'Linha não encontrada nesta conta.' });
	res.json(r);
});

/** Importação do OFX: multipart (campo arquivo/file/ofx + conta) ou JSON { conteudo, arquivo, conta }. */
module.exports.importarOfx = rota('120.02', 'importar o arquivo OFX', async (req, res) => {
	const lerCorpo = () => new Promise((resolve, reject) => {
		if (!String(req.headers['content-type'] || '').includes('multipart/form-data')) {
			const c = req.body || {};
			return resolve({ conteudo: c.conteudo || c.content, arquivo: c.arquivo || c.filename || 'extrato.ofx', conta: c.conta || c.conta_id });
		}
		const form = new formidable.IncomingForm({ keepExtensions: true, maxFileSize: 10 * 1024 * 1024 });
		form.parse(req, (err, campos, arquivos) => {
			if (err) return reject(new b.ErroBaixa(400, 'Não foi possível ler o arquivo enviado.'));
			const f = arquivos.arquivo || arquivos.file || arquivos.ofx;
			if (!f) return reject(new b.ErroBaixa(422, 'Escolha o arquivo OFX.'));
			const caminho = f.filepath || f.path;
			const buffer = fs.readFileSync(caminho);
			try { fs.unlinkSync(caminho); } catch (e) { /* temporário */ }
			const latin = /CHARSET:\s*(1252|CP1252|ISO-8859-1|8859)/i.test(buffer.toString('latin1').slice(0, 600));
			resolve({ conteudo: buffer.toString(latin ? 'latin1' : 'utf8'), arquivo: f.originalFilename || f.name || 'extrato.ofx', conta: campos.conta || campos.conta_id });
		});
	});
	const corpo = await lerCorpo();
	if (!corpo.conteudo) throw new b.ErroBaixa(422, 'Escolha o arquivo OFX.');
	const r = await extrato.importarOfx({
		conteudo: String(corpo.conteudo), arquivo: String(corpo.arquivo).slice(0, 255), contaEscolhida: Number(Array.isArray(corpo.conta) ? corpo.conta[0] : corpo.conta) || 0,
		contasPermitidas: await acesso.contas(req), filiais: await filiais.permitidas(req), usuario: req.userId,
	});
	if (r.extrato) {
		await auditoria.registrar(req, {
			tabela: 'cad_extratobanco_tabela', entidade: 'Extrato bancário importado', registroId: r.extrato, acao: 'I',
			depois: { arquivo: corpo.arquivo, conta: r.conta.nome, periodo: `${b.dataBr(r.inicio)} a ${b.dataBr(r.fim)}`, novas: r.novas, repetidas: r.repetidas },
			rotulos: { arquivo: 'Arquivo', conta: 'Conta', periodo: 'Período', novas: 'Transações novas', repetidas: 'Já importadas' },
			descricao: `OFX ${corpo.arquivo}: ${r.novas} transação(ões) nova(s)`,
		});
	}
	const textoSaldo = r.saldos_guardados ? ` Saldo do banco${r.saldo ? ` em ${b.dataBr(r.saldo.data)}: R$ ${b.moeda(r.saldo.valor)}` : ''} guardado (aba Saldos).` : '';
	res.json({ success: true, ...r, message: (r.novas ? `${r.novas} transação(ões) nova(s) na conta ${r.conta.nome}${r.repetidas ? `; ${r.repetidas} já estavam importadas` : ''}. ${r.sugeridas} com sugestão.` : `Nenhuma transação nova: o período ${b.dataBr(r.inicio)} a ${b.dataBr(r.fim)} já estava importado na conta ${r.conta.nome}.`) + textoSaldo });
});

module.exports.recalcularSugestoes = rota('120.01', 'atualizar as sugestões', async (req, res) => {
	const conta = await contaDaRequisicao(req, req.body.conta);
	const ini = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.data_inicial || '')) ? req.body.data_inicial : sugestao.somaDias(b.agora().data, -90);
	const fim = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.data_final || '')) ? req.body.data_final : b.agora().data;
	const lista = await filiais.permitidas(req);
	const r = await b.emTransacao(null, (t) => sugestao.recalcular(t, { conta: conta.codigo, inicio: ini, fim, filiais: lista }));
	res.json({ success: true, ...r });
});

/**
 * POST /conciliacao_bancaria/reprocessar { conta }: procura de novo os pares de todas as linhas pendentes da conta, de qualquer
 * data (sugestao.reprocessar). Mesma permissão de atualizar as sugestões (120.01): não concilia nem lança nada, só liga as
 * linhas cujo lançamento já foi conciliado fora daqui (como ao abrir a conta) e refaz as sugestões.
 */
module.exports.reprocessar = rota('120.01', 'reprocessar o extrato', async (req, res) => {
	const conta = await contaDaRequisicao(req, req.body && req.body.conta);
	const lista = await filiais.permitidas(req);
	const r = await b.emTransacao(null, (t) => sugestao.reprocessar(t, { conta: conta.codigo, filiais: lista }));
	const n = (qtd, um, varios) => `${qtd} ${qtd === 1 ? um : varios}`;
	const message = r.pendentes
		? `${n(r.pendentes, 'linha pendente', 'linhas pendentes')} de ${b.dataBr(r.inicio)} a ${b.dataBr(r.fim)} na conta ${conta.nome}: `
			+ `${n(r.ja_conciliadas, 'já estava conciliada (passou para Conciliadas)', 'já estavam conciliadas (passaram para Conciliadas)')}, `
			+ `${n(r.sugeridas, 'com sugestão', 'com sugestão')}, ${n(r.revisar, 'para revisar', 'para revisar')} e ${n(r.sem_sugestao, 'sem par', 'sem par')}.`
		: `Nenhuma linha pendente na conta ${conta.nome}.`;
	res.json({ success: true, conta: { codigo: conta.codigo, nome: conta.nome }, ...r, message });
});

module.exports.confirmar = rota('120.06', 'confirmar a conciliação', async (req, res) => {
	const ctx = await contexto(req);
	const r = await conciliacao.confirmar(ctx, req.body || {});
	await registrarLogs(req, r.logs);
	res.json({ success: true, conciliadas: r.conciliadas, linhas: r.linhas, message: `${r.conciliadas} ${r.conciliadas === 1 ? 'linha conciliada' : 'linhas conciliadas'}.` });
});

module.exports.desfazer = rota('120.07', 'desfazer a conciliação', async (req, res) => {
	const ctx = await contexto(req);
	const r = await conciliacao.desfazer(ctx, req.body || {});
	await registrarLogs(req, r.logs);
	res.json({ success: true, desfeitas: r.desfeitas, linhas: r.linhas, message: `${r.desfeitas} ${r.desfeitas === 1 ? 'conciliação desfeita' : 'conciliações desfeitas'}.` });
});

module.exports.ignorar = rota('120.06', 'ignorar as linhas', async (req, res) => {
	const ctx = await contexto(req);
	const r = await conciliacao.ignorar(ctx, req.body || {});
	await registrarLogs(req, r.logs);
	res.json({ success: true, linhas: r.linhas });
});

module.exports.escolherSugestao = rota('120.06', 'trocar a sugestão', async (req, res) => {
	const ctx = await contexto(req);
	const r = await conciliacao.escolherSugestao(ctx, req.body || {});
	await registrarLogs(req, r.logs);
	res.json({ success: true, linha: r.linha });
});

/** Filtro de período (data_inicio / data_fim) das buscas da linha; datas inválidas são ignoradas. */
function periodo(q, coluna, repl) {
	const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && b.dataValida(String(v)) ? String(v) : null);
	const ini = data(q.data_inicio);
	const fim = data(q.data_fim);
	let f = '';
	if (ini) { f += ` AND ${coluna} >= :periodo_ini`; repl.periodo_ini = ini; }
	if (fim) { f += ` AND ${coluna} < DATE_ADD(:periodo_fim, INTERVAL 1 DAY)`; repl.periodo_fim = fim; }
	return f;
}

/** Busca de títulos em aberto para a linha (Buscar / trocar sugestão / dividir), das empresas liberadas. */
module.exports.titulos = rota('120.01', 'buscar os títulos', async (req, res) => {
	const q = req.query;
	const tipo = q.tipo === 'P' ? 'P' : 'R';
	const condFilial = await filiais.condicao(req, 't.FILIAL');
	const texto = String(q.texto || q.busca || '').trim();
	const repl = { limite: Math.min(Number(q.limit) || 30, 100), offset: Math.max(Number(q.offset) || 0, 0) };
	let filtro = '';
	// Um título só (revisão da diferença): devolve também valor, desconto, juros, multa e acréscimo separados
	if (Number(q.codigo) > 0) { filtro = ' AND t.CODIGO = :codigo'; repl.codigo = Number(q.codigo); }
	if (texto) {
		const valor = listagem.valorDaBusca(texto);
		repl.texto = `%${texto}%`;
		repl.digitos = texto.replace(/\D/g, '');
		filtro = ` AND (t.DOCUMENTO LIKE :texto OR ${tipo === 'R' ? 'p.NOME LIKE :texto OR p.APELIDO LIKE :texto' : 'p.RAZAO_SOCIAL LIKE :texto OR p.NOME_FANTASIA LIKE :texto'}
			${repl.digitos.length >= 5 ? `OR REPLACE(REPLACE(REPLACE(${tipo === 'R' ? 'p.CPF' : 'p.CNPJ'}, '.', ''), '-', ''), '/', '') LIKE CONCAT('%', :digitos, '%')` : ''}
			${valor !== null ? 'OR ABS(t.VALOR - :valor) < 0.005' : ''} OR CAST(t.CODIGO AS CHAR) = :cod)`;
		repl.cod = texto;
		if (valor !== null) repl.valor = valor;
	}
	// Período do vencimento escolhido no modal de busca (data_inicio / data_fim, AAAA-MM-DD)
	filtro += periodo(q, 't.VENCIMENTO', repl);
	const base = `FROM ${b.FIN()}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'} t LEFT JOIN ${b.PUB()}.${tipo === 'R' ? 'cad_clie' : 'cad_forn'} p ON p.CODIGO = t.${tipo === 'R' ? 'CLIENTE' : 'FORNECEDOR'}
		WHERE IFNULL(t.VALOR_PAGO, 0) <= 0 AND (t.DATA_PGTO IS NULL OR t.DATA_PGTO < '1900-01-01') AND IFNULL(t.AGRUP_DESTINO, 0) = 0 ${condFilial} ${filtro}`;
	const [tot] = await b.consultar(`SELECT COUNT(*) AS total ${base}`, repl);
	const data = await b.consultar(`SELECT t.CODIGO AS codigo, t.FILIAL AS filial, TRIM(t.DOCUMENTO) AS documento, DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') AS vencimento,
		(t.VALOR - IFNULL(t.DESCONTO, 0) + IFNULL(t.JUROS, 0) + IFNULL(t.VALOR_MULTA, 0) ${tipo === 'R' ? '+ IFNULL(t.ACRESCIMO, 0)' : ''}) AS valor,
		${tipo === 'R' ? 'p.NOME' : "COALESCE(NULLIF(TRIM(p.NOME_FANTASIA), ''), p.RAZAO_SOCIAL)"} AS pessoa, ${tipo === 'R' ? 'p.CPF' : 'p.CNPJ'} AS documento_pessoa,
		t.VALOR AS valor_titulo, IFNULL(t.DESCONTO, 0) AS desconto, IFNULL(t.JUROS, 0) AS juros, IFNULL(t.VALOR_MULTA, 0) AS multa, ${tipo === 'R' ? 'IFNULL(t.ACRESCIMO, 0)' : '0'} AS acrescimo
		${base} ORDER BY ${texto ? 't.VENCIMENTO DESC' : 't.VENCIMENTO DESC'}, t.CODIGO DESC LIMIT :offset, :limite`, repl);
	const r2 = (x, c) => b.r2(x[c]);
	res.json({ total: Number(tot.total) || 0, data: data.map((x) => ({ ...x, valor: r2(x, 'valor'), valor_titulo: r2(x, 'valor_titulo'), desconto: r2(x, 'desconto'), juros: r2(x, 'juros'), multa: r2(x, 'multa'), acrescimo: r2(x, 'acrescimo'), tipo })) });
});

/**
 * Lançamentos não conciliados da conta (para escolher como sugestão da linha). Com `conciliados=1`, também os já conciliados
 * (no desktop ou na aba Lançamentos) que não estão ligados a nenhuma linha do extrato, para ligar a linha a eles sem mexer
 * na conciliação (ex.: um crédito do banco que no SAX foi baixado em vários lançamentos, título + juros de cada título).
 * `referencia` (AAAA-MM-DD, a data da linha): os mais próximos dessa data vêm primeiro.
 */
module.exports.lancamentosAbertos = rota('120.01', 'buscar os lançamentos', async (req, res) => {
	const conta = await contaDaRequisicao(req, req.query.conta);
	const texto = String(req.query.texto || '').trim();
	const repl = { conta: conta.codigo, limite: Math.min(Number(req.query.limit) || 30, 100), offset: Math.max(Number(req.query.offset) || 0, 0) };
	let filtro = '';
	let situacao = "IFNULL(CONCILIADO, 'N') <> 'S'";
	if (String(req.query.conciliados) === '1') {
		const ligados = await b.consultar(`SELECT MV_CONTA_ID AS mv FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CT_MOVTO_ID = :conta AND IFNULL(MV_CONTA_ID, '') <> ''`, { conta: conta.codigo });
		repl.ligados = [0, ...new Set(ligados.flatMap((v) => String(v.mv).split(/[;,\s]+/).map(Number).filter((n) => n > 0)))];
		situacao = `(${situacao} OR (CONCILIADO = 'S' AND CODIGO NOT IN (:ligados)))`;
	}
	const referencia = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.referencia || '')) && b.dataValida(String(req.query.referencia)) ? String(req.query.referencia) : null;
	if (referencia) repl.referencia = referencia;
	if (req.query.tipo === 'C' || req.query.tipo === 'D') { filtro += ' AND CREDITO_DEBITO = :tipo'; repl.tipo = req.query.tipo; }
	if (texto) {
		const valor = listagem.valorDaBusca(texto);
		repl.texto = `%${texto}%`;
		filtro += ` AND (CONVERT(HISTORICO USING utf8) LIKE :texto OR CAST(CODIGO AS CHAR) = :cod ${valor !== null ? 'OR ABS(VALOR - :valor) < 0.005' : ''})`;
		repl.cod = texto;
		if (valor !== null) repl.valor = valor;
	}
	filtro += periodo(req.query, 'DATA_MVTO', repl);
	const base = `FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND ${situacao} ${filtro}`;
	const [tot] = await b.consultar(`SELECT COUNT(*) AS total ${base}`, repl);
	const ordem = referencia
		? 'ABS(DATEDIFF(IF(CONCILIADO = \'S\' AND DATA_CONCILIACAO > \'1900-01-01\', DATA_CONCILIACAO, DATA_MVTO), :referencia)), DATA_MVTO DESC, CODIGO DESC'
		: 'DATA_MVTO DESC, CODIGO DESC';
	const data = await b.consultar(`SELECT CODIGO AS id, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data, CREDITO_DEBITO AS tipo, VALOR AS valor, CONVERT(HISTORICO USING utf8) AS historico,
		IF(CONCILIADO = 'S', 'S', 'N') AS conciliado, IF(CONCILIADO = 'S' AND DATA_CONCILIACAO > '1900-01-01', DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d'), NULL) AS data_conciliacao
		${base} ORDER BY ${ordem} LIMIT :offset, :limite`, repl);
	res.json({ total: Number(tot.total) || 0, data: data.map((x) => ({ ...x, valor: b.r2(x.valor) })) });
});

module.exports.conciliarLancamentos = rota('120.06', 'conciliar os lançamentos', async (req, res) => {
	const data = String((req.body || {}).data || '').slice(0, 10);
	if (data && data !== b.agora().data) await exigir(req, '120.10');
	const ctx = await contexto(req);
	const r = await conciliacao.conciliarLancamentos(ctx, { lancamentos: req.body.lancamentos, data: data || b.agora().data });
	await registrarLogs(req, r.logs);
	res.json({ success: true, conciliados: r.conciliados, message: `${r.conciliados} ${r.conciliados === 1 ? 'lançamento conciliado' : 'lançamentos conciliados'}.` });
});

module.exports.desconciliarLancamentos = rota('120.07', 'desconciliar os lançamentos', async (req, res) => {
	const ctx = await contexto(req);
	const r = await conciliacao.desconciliarLancamentos(ctx, { lancamentos: req.body.lancamentos });
	await registrarLogs(req, r.logs);
	res.json({ success: true, desconciliados: r.desconciliados, linhas_extrato: r.linhas_extrato, message: `${r.desconciliados} ${r.desconciliados === 1 ? 'lançamento desconciliado' : 'lançamentos desconciliados'}.` });
});

module.exports.detalhes = rota('120.08', 'carregar os detalhes da baixa', async (req, res) => res.json(await conciliacao.detalhes(await contexto(req), req.params.id)));
module.exports.origem = rota('120.09', 'carregar a origem do lançamento', async (req, res) => res.json(await conciliacao.origem(await contexto(req), req.params.id)));

module.exports.alterarDocumento = rota('120.13', 'alterar o documento', async (req, res) => {
	const r = await conciliacao.alterarDocumento(await contexto(req), { lancamento: req.params.id, documento: (req.body || {}).documento });
	await registrarLogs(req, r.logs);
	res.json({ success: true });
});

module.exports.alterarPlano = rota('120.03', 'alterar o plano do lançamento', async (req, res) => {
	const c = req.body || {};
	const r = await conciliacao.alterarPlano(await contexto(req), { lancamento: req.params.id, plano: c.plano, centro: c.centro, historico: c.historico });
	await registrarLogs(req, r.logs);
	res.json({ success: true });
});

module.exports.excluirLancamento = rota('120.04', 'excluir o lançamento', async (req, res) => {
	const r = await conciliacao.excluirLancamentoDireto(await contexto(req), { lancamento: req.params.id });
	await registrarLogs(req, r.logs);
	res.json({ success: true });
});

// ---------- regras de texto ----------
module.exports.regras = rota('120.01', 'carregar as regras', async (req, res) => res.json({ data: await regras.listar(), tipos: await regras.tipos() }));

const LOG_REGRA = { tabela: 'cad_extratobanco_texto', entidade: 'Regra de texto do extrato', rotulos: regras.ROTULOS };
const paraLogRegra = (r) => (r ? {
	descricao: r.descricao, tipo: r.tipo_nome, conta: r.conta_nome || '', banco: r.banco, plano: r.plano_nome ? `${r.plano} - ${r.plano_nome}` : r.plano || '',
	centro: r.centro_nome ? `${r.centro} - ${r.centro_nome}` : r.centro || '', historico: r.historico, gera_pagar: r.gera_pagar,
	fornecedor: r.fornecedor_nome || r.fornecedor || '', filial: r.filial || '', tipo_recebimento: r.tipo_recebimento_nome || r.tipo_recebimento || '',
} : null);

module.exports.gravarRegra = rota('122.03', 'gravar a regra', async (req, res) => {
	const codigo = Number(req.params.id) || 0;
	const r = await regras.gravar(req.body || {}, codigo);
	await auditoria.registrar(req, { ...LOG_REGRA, registroId: r.codigo, acao: codigo ? 'A' : 'I', antes: paraLogRegra(r.antes), depois: paraLogRegra(r.depois), descricao: r.depois && r.depois.descricao });
	res.status(codigo ? 200 : 201).json({ success: true, codigo: r.codigo, regra: r.depois });
});

module.exports.excluirRegra = rota('122.03', 'excluir a regra', async (req, res) => {
	const r = await regras.excluir(req.params.id);
	await auditoria.registrar(req, { ...LOG_REGRA, registroId: Number(req.params.id), acao: 'E', antes: paraLogRegra(r.antes), descricao: r.antes.descricao });
	res.json({ success: true });
});

// ---------- Open Finance ----------
/**
 * Sincronização manual: NÃO chama a TecnoSpeed. Traz o extrato que a sincronização automática já gravou (sugestões
 * refeitas no período dela) e informa a próxima automática; 409 se a automática ainda não trouxe nada.
 */
module.exports.sincronizarOpenFinance = rota('120.02', 'sincronizar o Open Finance', async (req, res) => {
	const conta = await contaDaRequisicao(req, (req.body || {}).conta);
	const lista = await filiais.permitidas(req);
	const r = await openFinance.atualizarPelaAutomatica(conta.codigo, { filiais: lista, usuario: req.userId });
	res.json({ success: true, message: r.mensagem, ...r });
});

// ---------- aba Saldos ----------
const ROT_SALDO = { conta: 'Conta', data: 'Data', tipo: 'Tipo do saldo', saldo: 'Saldo', observacao: 'Observação' };
const paraLogSaldo = (p, conta) => (p ? {
	conta: conta ? conta.nome : p.conta, data: b.dataBr(p.data), tipo: p.tipo === 'D' ? 'Disponível' : 'Contábil', saldo: `R$ ${b.moeda(p.saldo)}`, observacao: p.observacao || '',
} : null);

/** Conta da aba Saldos: só as liberadas ao usuário; outra empresa ou conta não liberada responde 404 (seção 4.2 do documento). */
async function contaSaldos(req, valor) {
	const codigo = Number(helper.verificarDecodificarPk(valor)) || 0;
	if (!codigo) throw new saldos.ErroSaldos(422, 'Escolha a conta.');
	const conta = await acesso.conta(req, codigo);
	if (!conta) throw new saldos.ErroSaldos(404, 'Conta não encontrada entre as contas liberadas para você (contas do colaborador e liberação de filial).');
	return conta;
}

module.exports.saldos = rota('120.01', 'calcular os saldos', async (req, res) => {
	const conta = await contaSaldos(req, req.query.conta);
	res.json({ conta, ...(await saldos.consultar(conta, req.query)) });
});

module.exports.saldosDia = rota('120.01', 'carregar o dia', async (req, res) => {
	const conta = await contaSaldos(req, req.query.conta);
	res.json({ conta, ...(await saldos.dia(conta, String(req.query.data || ''), req.query)) });
});

/** Um saldo informado (link do Log de usuário): o saldo e a conta, se estiver liberada. */
module.exports.saldoInformado = rota('120.01', 'carregar o saldo informado', async (req, res) => {
	const p = await saldos.lerPonto(req.params.id);
	if (!p) return res.status(404).json({ message: 'Saldo informado não encontrado (pode ter sido excluído).' });
	const conta = await contaSaldos(req, p.conta);
	res.json({ ...p, conta });
});

module.exports.informarSaldo = rota('120.02', 'informar o saldo do banco', async (req, res) => {
	const c = req.body || {};
	const conta = await contaSaldos(req, c.conta);
	const erros = [];
	const data = /^\d{4}-\d{2}-\d{2}$/.test(String(c.data || '')) ? String(c.data) : '';
	if (!data) erros.push('Informe a data do saldo.');
	else if (data > b.agora().data) erros.push('A data do saldo não pode ser depois de hoje.');
	const valor = typeof c.saldo === 'string' ? Number(c.saldo.includes(',') ? c.saldo.replace(/\./g, '').replace(',', '.') : c.saldo) : Number(c.saldo);
	if (c.saldo === '' || c.saldo === null || c.saldo === undefined || !Number.isFinite(valor)) erros.push('Informe o saldo (pode ser negativo).');
	else if (Math.abs(valor) >= 1e15) erros.push('Saldo grande demais.');
	const tipo = c.tipo === 'D' ? 'D' : 'C';
	if (erros.length) return res.status(422).json({ success: false, message: erros.join('<br>'), erros });
	const r = await b.emTransacao(null, (t) => saldos.informar(t, { conta: conta.codigo, data, tipo, saldo: valor, observacao: c.observacao, usuario: req.userId }));
	await auditoria.registrar(req, {
		tabela: 'cad_extratobanco_saldo', entidade: 'Saldo do banco informado', registroId: r.codigo, acao: r.antes ? 'A' : 'I',
		antes: paraLogSaldo(r.antes, conta), depois: paraLogSaldo(r.depois, conta), rotulos: ROT_SALDO,
		descricao: `${conta.nome}: saldo ${tipo === 'D' ? 'disponível' : 'contábil'} de ${b.dataBr(data)} = R$ ${b.moeda(valor)}`,
	});
	res.status(r.antes ? 200 : 201).json({ success: true, codigo: r.codigo, ponto: r.depois, message: r.antes ? 'Saldo informado alterado.' : 'Saldo informado guardado.' });
});

module.exports.excluirSaldo = rota('120.04', 'excluir o saldo informado', async (req, res) => {
	const p = await saldos.lerPonto(req.params.id);
	if (!p) return res.status(404).json({ message: 'Saldo informado não encontrado.' });
	const conta = await contaSaldos(req, p.conta);
	if (p.origem !== 'M') {
		return res.status(409).json({ success: false, message: `Só o saldo informado à mão pode ser excluído. Este veio do ${p.origem === 'F' ? 'Open Finance' : 'arquivo OFX'} e fica como registro do que o banco informou.` });
	}
	await b.emTransacao(null, (t) => saldos.excluir(t, p.codigo));
	await auditoria.registrar(req, { tabela: 'cad_extratobanco_saldo', entidade: 'Saldo do banco informado', registroId: p.codigo, acao: 'E', antes: paraLogSaldo(p, conta), rotulos: ROT_SALDO, descricao: `${conta.nome}: saldo de ${b.dataBr(p.data)} excluído` });
	res.json({ success: true });
});

/** "Buscar saldo agora": o saldo que a sincronização automática trouxe do Open Finance (não chama a TecnoSpeed). */
module.exports.buscarSaldo = rota('120.02', 'buscar o saldo no Open Finance', async (req, res) => {
	const conta = await contaSaldos(req, (req.body || {}).conta);
	const r = await openFinance.lerSaldo(conta.codigo, { usuario: req.userId });
	res.json({ success: true, ...r });
});
