const db = require('../../databases/sq_principal');
const { QueryTypes } = require('sequelize');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { mensagem } = require('../../middlewares/permissao_ppcp');
const retrabalhos = require('../../services/ppcp/retrabalho');
const servico = require('../../services/ppcp/retrabalho_despesa');
const leitura = require('../../utils/leitura_comprovante');
const tetoGastos = require('../../services/financeiro/teto_gastos');
const ascii = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '');

/*
 * PPCP > Retrabalhos > Despesas (docs/retrabalhos/despesas.md). Regras em services/ppcp/retrabalho_despesa.js.
 *   GET    /retrabalho/:id/despesas                despesas do retrabalho, totais e permissões (1048.01)
 *   GET    /retrabalho/despesas                    fila de despesas (padrão: aguardando aprovação) (1048.01)
 *   GET    /retrabalho/despesa/:despesaId          uma despesa (1048.01)
 *   POST   /retrabalho/:id/despesas                lança (1048.10), com o comprovante opcional
 *   PUT    /retrabalho/despesa/:despesaId          altera a pendente (1048.10); troca ou remove o comprovante
 *   DELETE /retrabalho/despesas?ids=               exclui pendentes/recusadas, tudo ou nada (1048.10)
 *   POST   /retrabalho/despesas/ler_comprovante    lê a foto do comprovante e sugere os campos, sem gravar (1048.10)
 *   POST   /retrabalho/despesas/aprovar            aprova e gera os títulos a pagar, tudo ou nada (1048.11)
 *   POST   /retrabalho/despesas/recusar            recusa com o motivo (1048.11)
 * Erros: 403 com o caminho da permissão, 404 (não existe ou empresa não liberada), 409 (aprovada/travada), 422 { message, erros }.
 */

const LOG = { tabela: 'retrabalho_despesa', entidade: 'Despesa do retrabalho', rotulos: servico.ROTULOS };
const contasPagar = () => require('../financeiro/contas_pagar')._cadastro; // na hora de usar (o módulo lê a empresa ao carregar)

const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);
const negar = (res, codigo) => res.status(403).json({ success: false, message: mensagem(codigo), permissao: codigo });
const idDe = (v) => servico.inteiro(helper.verificarDecodificarPk(v));
const idsDe = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map(idDe).filter(Boolean);

function falha(res, erro, contexto) {
	if (erro && erro.status && erro.status < 500) return res.status(erro.status).json({ success: false, message: erro.message, ...(erro.erros ? { erros: erro.erros } : {}) });
	console.error(`Despesas do retrabalho (${contexto}):`, erro);
	return res.status(500).json({ success: false, message: `Não foi possível ${contexto} agora. Tente novamente.` });
}
const invalido = (res, erros) => res.status(422).json({ success: false, message: `Corrija os campos:<br>- ${erros.join('<br>- ')}`, erros });

/** Como a despesa aparece no log (nomes por extenso). */
function paraLog(d, comprovante) {
	if (!d) return null;
	return {
		retrabalho: d.retrabalho, data: servico.dataBr(d.data), descricao: d.descricao, valor: servico.moedaBr(d.valor),
		fornecedor: d.fornecedor ? `${d.fornecedor} - ${d.fornecedor_nome || ''}` : '', documento: d.documento || '', vencimento: servico.dataBr(d.vencimento),
		plano: d.plano ? `${d.plano} - ${d.plano_nome || ''}` : '', centro: d.centro ? `${d.centro} - ${d.centro_nome || ''}` : '',
		situacao: servico.SITUACOES[d.situacao] || d.situacao, motivo_recusa: d.motivo_recusa || '', titulo: d.titulo || '',
		comprovante: comprovante !== undefined ? comprovante : d.comprovante_nome || '',
	};
}

async function retrabalhoVisivel(req, res, id) {
	const r = await retrabalhos.carregar(idDe(id), { req });
	if (!r) { res.status(404).json({ success: false, message: `Retrabalho ${id} não encontrado.` }); return null; }
	return r;
}

/** Comprovante do corpo ({ nome, conteudo }) já conferido (tipo e 5 MB). Devolve { erro } ou { arquivo } ou {}. */
function lerComprovanteDoCorpo(corpo) {
	const c = corpo && corpo.comprovante;
	if (!c || !c.conteudo) return {};
	const { erros, anexos } = retrabalhos.lerAnexos([c], { existentes: 0 });
	if (erros.length) return { erro: erros };
	return { arquivo: anexos[0] };
}

/* ---------------------------------------------------------------- consultas */

module.exports.listar = async function (req, res) {
	try {
		const r = await retrabalhoVisivel(req, res, req.params.id);
		if (!r) return;
		const [data, totais, lancar, aprovar] = await Promise.all([servico.listar(r.codigo), servico.totais(r.codigo), pode(req, '1048.10'), pode(req, '1048.11')]);
		res.json({ retrabalho: r.codigo, filial: r.filial, data, totais, permissoes: { lancar, aprovar } });
	} catch (erro) { falha(res, erro, 'carregar as despesas do retrabalho'); }
};

module.exports.listarTodas = async function (req, res) {
	try {
		const [r, lancar, aprovar] = await Promise.all([servico.listarTodas(req, req.query), pode(req, '1048.10'), pode(req, '1048.11')]);
		res.json({ ...r, permissoes: { lancar, aprovar } });
	} catch (erro) { falha(res, erro, 'carregar as despesas'); }
};

module.exports.ler = async function (req, res) {
	try {
		const d = await servico.carregar(idDe(req.params.despesaId), { req });
		if (!d) return res.status(404).json({ success: false, message: 'Despesa não encontrada.' });
		const [comp] = await servico.completarTitulos([d]);
		res.json(comp);
	} catch (erro) { falha(res, erro, 'carregar a despesa'); }
};

/* ---------------------------------------------------------------- leitura do comprovante */

module.exports.lerComprovante = async function (req, res) {
	try {
		const a = (req.body && (req.body.arquivo || req.body.comprovante)) || {};
		const { erro, arquivo } = lerComprovanteDoCorpo({ comprovante: a });
		if (erro) return invalido(res, erro);
		if (!arquivo) return invalido(res, ['Escolha a foto do comprovante.']);
		const r = await leitura.ler(arquivo.conteudo, arquivo.tipo);
		res.json({ success: true, ...r });
	} catch (erro) { falha(res, erro, 'ler o comprovante'); }
};

/* ---------------------------------------------------------------- gravação */

module.exports.criar = async function (req, res) {
	const t = await db.transaction();
	try {
		const r = await retrabalhos.carregar(idDe(req.params.id), { req, transaction: t });
		if (!r) { await t.rollback(); return res.status(404).json({ success: false, message: `Retrabalho ${req.params.id} não encontrado.` }); }
		const { erros, dados } = await servico.validar(req.body || {}, { transaction: t });
		const comp = lerComprovanteDoCorpo(req.body);
		if (comp.erro) erros.push(...comp.erro);
		if (erros.length) { await t.rollback(); return invalido(res, erros); }
		const id = await servico.inserir(r.codigo, dados, req.userId, t);
		if (comp.arquivo) await servico.gravarComprovante(r.codigo, id, comp.arquivo, { usuario: req.userId, origem: dados.origem, trocar: false }, t);
		await t.commit();
		const d = await servico.carregar(id);
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(d), descricao: `Retrabalho ${r.codigo}: despesa ${id} lançada (${d.descricao}, R$ ${servico.moedaBr(d.valor)})` });
		res.status(201).json({ success: true, message: 'Despesa lançada. Ela aguarda a aprovação para gerar o financeiro.', data: d });
	} catch (erro) { await t.rollback().catch(() => {}); falha(res, erro, 'lançar a despesa'); }
};

module.exports.alterar = async function (req, res) {
	const t = await db.transaction();
	try {
		const atual = await servico.carregar(idDe(req.params.despesaId), { req, transaction: t, travar: true });
		if (!atual) { await t.rollback(); return res.status(404).json({ success: false, message: 'Despesa não encontrada.' }); }
		const motivo = servico.travada(atual, 'alterar');
		if (motivo) { await t.rollback(); return res.status(409).json({ success: false, message: motivo }); }
		const corpo = req.body || {};
		const { erros, dados } = await servico.validar(corpo, { atual, transaction: t });
		const comp = lerComprovanteDoCorpo(corpo);
		if (comp.erro) erros.push(...comp.erro);
		if (erros.length) { await t.rollback(); return invalido(res, erros); }
		await servico.atualizar(atual.id, dados, req.userId, t);
		let comprovante;
		if (comp.arquivo) { await servico.gravarComprovante(atual.retrabalho, atual.id, comp.arquivo, { usuario: req.userId, origem: dados.origem }, t); comprovante = comp.arquivo.nome; }
		else if (corpo.remover_comprovante) { await servico.executar(`DELETE FROM ${bancoEmpresa.prefixo()}_principal.retrabalho_anexo WHERE DESPESA = :id`, { id: atual.id }, t); comprovante = ''; }
		await t.commit();
		const d = await servico.carregar(atual.id);
		await auditoria.registrar(req, { ...LOG, registroId: atual.id, acao: 'A', antes: paraLog(atual), depois: paraLog(d, comprovante), descricao: `Retrabalho ${atual.retrabalho}: despesa ${atual.id} alterada` });
		res.json({ success: true, message: 'Despesa alterada.', data: d });
	} catch (erro) { await t.rollback().catch(() => {}); falha(res, erro, 'alterar a despesa'); }
};

module.exports.excluir = async function (req, res) {
	const t = await db.transaction();
	try {
		const ids = idsDe((req.body && req.body.ids) || req.query.ids || req.params.despesaId);
		if (!ids.length) { await t.rollback(); return invalido(res, ['Escolha as despesas a excluir.']); }
		const lista = await servico.carregarVarios(ids, { req, transaction: t });
		const faltam = ids.filter((id) => !lista.some((d) => d.id === id));
		if (faltam.length) { await t.rollback(); return res.status(404).json({ success: false, message: `Despesa não encontrada: ${faltam.join(', ')}.` }); }
		const conflitos = lista.map((d) => ({ id: d.id, motivo: servico.travada(d, 'excluir') })).filter((c) => c.motivo);
		if (conflitos.length) {
			await t.rollback();
			return res.status(409).json({ success: false, message: `Nenhuma despesa foi excluída:<br>- ${conflitos.map((c) => c.motivo).join('<br>- ')}`, conflitos });
		}
		await servico.excluir(ids, t);
		await t.commit();
		await auditoria.registrarLote(req, lista.map((d) => ({ ...LOG, registroId: d.id, acao: 'E', antes: paraLog(d), descricao: `Retrabalho ${d.retrabalho}: despesa ${d.id} excluída (${d.descricao}, R$ ${servico.moedaBr(d.valor)})` })));
		res.json({ success: true, message: ids.length === 1 ? 'Despesa excluída.' : `${ids.length} despesas excluídas.` });
	} catch (erro) { await t.rollback().catch(() => {}); falha(res, erro, 'excluir as despesas'); }
};

/* ---------------------------------------------------------------- aprovação */

/**
 * POST /retrabalho/despesas/aprovar { ids, fornecedor?, vencimento?, plano?, centro?, tipo_pagamento? } (1048.11).
 * Os dados do corpo completam o que a despesa não tem (plano e centro do corpo valem para todas). Tudo ou nada: com
 * qualquer pendência (dado faltando, regra do Contas a pagar, teto de gastos) nenhuma é aprovada (422/403 com a lista).
 * Cada despesa gera um título em aberto (ct_pagar) na empresa do retrabalho e fica Aprovada com o número do título.
 */
module.exports.aprovar = async function (req, res) {
	const corpo = req.body || {};
	const ids = idsDe(corpo.ids);
	if (!ids.length) return invalido(res, ['Escolha as despesas a aprovar.']);
	const t = await db.transaction();
	try {
		const lista = await servico.carregarVarios(ids, { req, transaction: t });
		const faltam = ids.filter((id) => !lista.some((d) => d.id === id));
		if (faltam.length) { await t.rollback(); return res.status(404).json({ success: false, message: `Despesa não encontrada: ${faltam.join(', ')}.` }); }
		// Valores do corpo conferidos uma vez
		const erros = [];
		for (const [campo, existe, rotulo] of [['fornecedor', servico.existeFornecedor, 'Fornecedor'], ['plano', servico.existePlano, 'Plano financeiro'], ['centro', servico.existeCentro, 'Centro de custo']]) {
			const v = servico.inteiro(corpo[campo]);
			if (!v) continue;
			const e = await existe(v, t);
			if (!e) erros.push(`${rotulo} ${v} não encontrado.`);
			else if (!e.ativo && campo !== 'fornecedor') erros.push(`${rotulo} ${v} está inativo.`);
		}
		if (corpo.vencimento && !servico.dataValida(corpo.vencimento)) erros.push('Vencimento inválido.');
		const validarPagar = contasPagar().validar;
		const titulos = [];
		for (const d of lista) {
			const m = servico.montarTitulo(d, corpo);
			erros.push(...m.erros);
			if (m.erros.length) continue;
			const regras = await validarPagar(m.titulo, true, req);
			erros.push(...regras.map((e) => `Despesa ${d.id}: ${e}`));
			titulos.push({ despesa: d, titulo: m.titulo });
		}
		if (erros.length) { await t.rollback(); return invalido(res, [...new Set(erros)]); }
		const teto = await tetoGastos.conferir(req, titulos.map((x) => tetoGastos.doTitulo(x.titulo)));
		if (teto.length) { await t.rollback(); return res.status(403).json({ success: false, message: new tetoGastos.ErroTetoGastos(teto).mensagem, erros: teto, teto_gastos: true }); }

		const FIN = `${bancoEmpresa.prefixo()}_financeiro`;
		const quando = servico.agora();
		const gerados = [];
		for (const { despesa: d, titulo: x } of titulos) {
			// Título novo em aberto, como o Contas a pagar grava (sem valor pago, data de pagamento nem caixa)
			const [codigo] = await db.query(`INSERT INTO ${FIN}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, ID_PROJETO,
					PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO, COMPETENCIA, IMPRESSO,
					AGRUP_ORIGEM, AGRUP_DESTINO, PROVISAO)
				VALUES (:filial, :documento, :fornecedor, :valor, :vencimento, :historico, :plano, 0, :centro, NULL, 'N', 0, 0, :hoje, 0, 0, 0, 1, ' ',
					:tipo, :competencia, 'N', 0, 0, 'N')`, {
				replacements: {
					filial: x.filial, documento: x.documento, fornecedor: x.fornecedor, valor: x.valor, vencimento: x.vencimento,
					historico: Buffer.from(ascii(x.historico), 'latin1'), plano: x.centro_custo, centro: x.depart, hoje: servico.hoje(),
					tipo: x.tipo_pagamento || 0, competencia: x.competencia,
				}, transaction: t, type: QueryTypes.INSERT,
			});
			const [, afetadas] = await db.query(`UPDATE ${bancoEmpresa.prefixo()}_principal.retrabalho_despesa SET SITUACAO = 'A', TITULO = :titulo, FORNECEDOR = :fornecedor,
					VENCIMENTO = :vencimento, PLANO = :plano, CENTRO = :centro, MOTIVO_RECUSA = '', APROVADO_POR = :usuario, APROVADO_EM = :quando
				WHERE ID = :id AND SITUACAO = 'P'`, {
				replacements: { titulo: Number(codigo), fornecedor: x.fornecedor, vencimento: x.vencimento, plano: x.centro_custo, centro: x.depart, usuario: req.userId, quando, id: d.id },
				transaction: t, type: QueryTypes.UPDATE,
			});
			if (!afetadas) throw new servico.ErroDespesa(409, `A despesa ${d.id} mudou enquanto era aprovada (outro usuário). Nenhuma despesa foi aprovada: atualize a tela e tente de novo.`);
			gerados.push({ despesa: d, titulo: Number(codigo) });
		}
		await t.commit();

		const lerPagar = contasPagar().lerParaLog;
		const depois = await servico.carregarVarios(ids);
		await auditoria.registrarLote(req, gerados.map(({ despesa: d }) => {
			const novo = depois.find((x) => x.id === d.id);
			return { ...LOG, registroId: d.id, acao: 'A', antes: paraLog(d), depois: paraLog(novo), descricao: `Retrabalho ${d.retrabalho}: despesa ${d.id} aprovada, título ${novo && novo.titulo} gerado` };
		}));
		for (const g of gerados) {
			await auditoria.registrar(req, { ...contasPagar().LOG, registroId: g.titulo, acao: 'I', depois: await lerPagar(g.titulo), descricao: `doc. ${g.despesa.documento || ''} (despesa ${g.despesa.id} do retrabalho ${g.despesa.retrabalho})`.trim() });
		}
		const total = servico.moedaBr(gerados.reduce((s, g) => s + g.despesa.valor, 0));
		res.json({
			success: true,
			message: gerados.length === 1
				? `Despesa aprovada: título ${gerados[0].titulo} gerado no Contas a pagar (R$ ${total}).`
				: `${gerados.length} despesas aprovadas: títulos ${gerados.map((g) => g.titulo).join(', ')} gerados no Contas a pagar (R$ ${total}).`,
			titulos: gerados.map((g) => ({ despesa: g.despesa.id, titulo: g.titulo })),
		});
	} catch (erro) { await t.rollback().catch(() => {}); falha(res, erro, 'aprovar as despesas'); }
};

/** POST /retrabalho/despesas/recusar { ids, motivo } (1048.11): só as pendentes; o motivo é obrigatório. */
module.exports.recusar = async function (req, res) {
	const corpo = req.body || {};
	const ids = idsDe(corpo.ids);
	const motivo = String(corpo.motivo || '').replace(/\s+/g, ' ').trim().slice(0, 255);
	const erros = [];
	if (!ids.length) erros.push('Escolha as despesas a recusar.');
	if (!motivo) erros.push('Informe o motivo da recusa.');
	if (erros.length) return invalido(res, erros);
	const t = await db.transaction();
	try {
		const lista = await servico.carregarVarios(ids, { req, transaction: t });
		const faltam = ids.filter((id) => !lista.some((d) => d.id === id));
		if (faltam.length) { await t.rollback(); return res.status(404).json({ success: false, message: `Despesa não encontrada: ${faltam.join(', ')}.` }); }
		const fora = lista.filter((d) => d.situacao !== 'P');
		if (fora.length) { await t.rollback(); return res.status(409).json({ success: false, message: `Só despesas aguardando aprovação podem ser recusadas: ${fora.map((d) => `${d.id} (${d.situacao_nome.toLowerCase()})`).join(', ')}.` }); }
		await servico.executar(`UPDATE ${bancoEmpresa.prefixo()}_principal.retrabalho_despesa SET SITUACAO = 'R', MOTIVO_RECUSA = :motivo, APROVADO_POR = :usuario, APROVADO_EM = :quando
			WHERE ID IN (:ids) AND SITUACAO = 'P'`, { motivo, usuario: req.userId, quando: servico.agora(), ids }, t);
		await t.commit();
		const depois = await servico.carregarVarios(ids);
		await auditoria.registrarLote(req, lista.map((d) => ({ ...LOG, registroId: d.id, acao: 'A', antes: paraLog(d), depois: paraLog(depois.find((x) => x.id === d.id)), descricao: `Retrabalho ${d.retrabalho}: despesa ${d.id} recusada` })));
		res.json({ success: true, message: ids.length === 1 ? 'Despesa recusada.' : `${ids.length} despesas recusadas.` });
	} catch (erro) { await t.rollback().catch(() => {}); falha(res, erro, 'recusar as despesas'); }
};
