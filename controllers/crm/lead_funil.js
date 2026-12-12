const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { ErroFiltro } = require('../../utils/filtro_avancado');
const regras = require('./lead_regras');
const lead = require('./lead');
const tarefasCrm = require('./oportunidade_tarefas');
const compromissosDoLead = require('./lead_compromissos');

/*
 * CRM e BI > Leads, Etapa 4c (decisão 24 de docs/crm/01_leads_levantamento.md):
 *
 * - Funil de leads (u_dashboardcrmleadpipeline.pas, 191.01): uma coluna por fase da estratégia escolhida, com a
 *   quantidade de leads e os cartões (os mais quentes primeiro, depois pelo nome). Os filtros são os da listagem de
 *   leads (menos a fase) e a visibilidade é a mesma (191.11, 191.12 e empresa da estratégia). Arrastar o cartão usa o
 *   PUT /crm_lead/:id/fase, com as regras da troca de fase. O desktop contava os leads por fase com SQL próprio, que
 *   ignorava o filtro de visibilidade nos totais; aqui totais e cartões saem da mesma condição.
 * - Relatório de leads (u_relLeadsCRM.pas, permissão 191.17): os leads dos filtros e da ordem da listagem, com notas,
 *   histórico de situação, tarefas e indicações quando pedidos. O PDF é montado no front (agrupamento, tipo
 *   detalhado/simples). Compromissos da Agenda ligados ao lead entram desde a Etapa 5 (compromissos=1); chamadas não
 *   foram migradas (decisão 7 de docs/crm/02_tarefas_levantamento.md). O desktop gerava sem permissão.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const CARTOES_POR_FASE = 30;
const CARTOES_MAXIMO = 3000;
const LIMITE_RELATORIO = 3000;
const ORDEM_CARTOES = "FIELD(UPPER(TRIM(l.PROBABILIDADE)), 'QUENTE', 'MEDIA', 'FRIA'), l.DESCRICAO, l.ID_LEAD";
const sim = (v) => v === '1' || v === 'S' || v === true || v === 1;

/** Tarefas abertas e atrasadas de cada lead (cartões), quando as tarefas do CRM estão disponíveis. */
async function tarefasAbertas(ids) {
	if (!ids.length || !tarefasCrm.resumoDeVarias) return {};
	try { return await tarefasCrm.resumoDeVarias(ids, undefined, 'L'); } catch (e) { return {}; }
}

/**
 * GET /crm_lead/funil (191.01) — estrategia (obrigatória) + filtros da listagem (a fase é ignorada). Devolve as colunas
 * na ordem das fases, cada uma com a quantidade e até 30 cartões, e "Fora das fases" quando houver lead numa fase que
 * não é da estratégia (ou sem fase).
 */
async function funil(req, res) {
	if (await regras.semPermissao(req, res, '01')) return;
	const q = { ...(req.query || {}) };
	delete q.fase;
	delete q.ids;
	const estrategia = Number(q.estrategia) || 0;
	if (!estrategia) return res.status(422).json({ message: 'Escolha a estratégia do funil.', erros: ['Escolha a estratégia do funil.'] });
	q.estrategia = String(estrategia);
	try {
		// Estratégia de empresa não liberada ao usuário: 404, como na listagem (visibilidade pela empresa da estratégia)
		const [est] = await consultar(`SELECT est.ID_ESTRATEGIA id, TRIM(est.DESCRICAO) nome FROM ${PRI()}.crm_estrategia est
			WHERE est.ID_ESTRATEGIA = :estrategia${await filiais.condicao(req, 'est.LIG_ID_EMPRESA')}`, { estrategia });
		if (!est) return res.status(404).json({ message: 'Estratégia não encontrada.' });
		const fases = await lead.fasesDa(estrategia);
		const filtro = await lead.condicoes(q, req);
		const grupos = await consultar(`SELECT COALESCE(l.LIG_ID_FASE, 0) fase, COUNT(*) quantidade
			FROM ${lead.ORIGEM()} ${filtro.sql} GROUP BY COALESCE(l.LIG_ID_FASE, 0)`, filtro.repl);
		const linhas = await consultar(`SELECT ${lead.CAMPOS()} FROM ${lead.ORIGEM()} ${filtro.sql}
			ORDER BY ${ORDEM_CARTOES} LIMIT ${CARTOES_MAXIMO}`, filtro.repl);
		const tarefas = await tarefasAbertas(linhas.map((l) => Number(l.codigo)));
		const cartao = (r) => {
			const l = lead.paraLinha(r);
			const t = tarefas[l.codigo] || {};
			return {
				codigo: l.codigo, nome: l.nome, email: l.email, telefone: l.telefone, probabilidade: l.probabilidade,
				evento: l.evento, situacao: l.situacao, situacao_cor: l.situacao_cor, vendedor: l.vendedor, operador: l.operador,
				vencimento: l.vencimento, vencido: l.vencido, convertido: l.convertido, duplicado_de: l.duplicado_de,
				proximo_retorno: l.retorno_concluido === 'S' ? null : l.proximo_retorno,
				tarefas_abertas: Number(t.tarefas_abertas) || 0, tarefas_atrasadas: Number(t.tarefas_atrasadas) || 0,
			};
		};
		const quantidadeDa = (codigo) => Number((grupos.find((g) => Number(g.fase) === codigo) || {}).quantidade) || 0;
		const colunas = fases.map((f, i) => ({
			fase: f.codigo, nome: f.descricao, ordem: i + 1, cor: f.cor, encerra: f.encerra ? 'S' : 'N', manual: f.manual,
			quantidade: quantidadeDa(f.codigo),
			cartoes: linhas.filter((l) => Number(l.fase_id) === f.codigo).slice(0, CARTOES_POR_FASE).map(cartao),
		}));
		const daEstrategia = new Set(fases.map((f) => f.codigo));
		const fora = grupos.filter((g) => !daEstrategia.has(Number(g.fase)));
		if (fora.length) {
			colunas.push({
				fase: null, nome: 'Fora das fases', ordem: colunas.length + 1, cor: 0, encerra: 'N', manual: false, fora: true,
				quantidade: fora.reduce((s, g) => s + Number(g.quantidade), 0),
				cartoes: linhas.filter((l) => !daEstrategia.has(Number(l.fase_id) || 0)).slice(0, CARTOES_POR_FASE).map(cartao),
			});
		}
		res.json({
			estrategia: { codigo: Number(est.id), nome: est.nome }, quantidade: colunas.reduce((s, c) => s + c.quantidade, 0),
			cartoes_por_fase: CARTOES_POR_FASE, colunas,
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao montar o funil de leads:', erro);
		res.status(500).json({ message: 'Erro ao carregar o funil de leads.' });
	}
}

/* ---------- relatório ---------- */

const agruparPor = (linhas, chave) => linhas.reduce((m, l) => { (m[l[chave]] = m[l[chave]] || []).push(l); return m; }, {});

/** Notas, histórico, tarefas, compromissos e indicações de vários leads de uma vez (cada bloco só quando pedido). */
async function blocosDoRelatorio(ids, { notas, historico, tarefas, compromissos, indicacoes }) {
	const r = { notas: {}, historico: {}, tarefas: {}, compromissos: {}, indicacoes: {} };
	if (!ids.length) return r;
	const lista = ids.join(',');
	if (notas || historico) {
		const linhas = await consultar(`SELECT n.LIG_ID_LEAD lead, IF(n.STATUS = 'HISTORICO' OR n.REGISTRO = 'True', 'S', 'N') automatico, TRIM(n.STATUS) tipo,
				n.mensagem mensagem, DATE_FORMAT(NULLIF(n.DATA_REGISTRO, '0000-00-00'), '%Y-%m-%d') data, TIME_FORMAT(n.HORA_REGISTRO, '%H:%i') hora,
				COALESCE(NULLIF(TRIM(u.APELIDO), ''), TRIM(u.NOME)) usuario, IF(n.CONTATO_TELEFONICO_EFETUADO = 'S', 'S', 'N') contato_telefonico
			FROM ${PRI()}.crm_lead_auditoria n LEFT JOIN ${PUB()}.cad_vend u ON u.CODIGO = n.LIG_ID_USUARIO
			WHERE n.LIG_ID_LEAD IN (${lista}) ORDER BY n.LIG_ID_LEAD, n.DATA_REGISTRO, n.HORA_REGISTRO, n.ID_AUDITORIA`);
		const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
		const limpo = linhas.map((n) => ({ ...n, mensagem: String((ehRtf(n.mensagem) ? rtfParaTexto(n.mensagem) : n.mensagem) || '').trim() }));
		// Histórico = linhas automáticas (troca de fase, situação, atribuição...); notas = o que o usuário escreveu
		if (notas) r.notas = agruparPor(limpo.filter((n) => n.automatico === 'N'), 'lead');
		if (historico) r.historico = agruparPor(limpo.filter((n) => n.automatico === 'S'), 'lead');
	}
	if (tarefas) {
		const novas = (await tarefasCrm.disponivel().catch(() => false))
			? await consultar(`SELECT t.CRM_ID lead, TRIM(t.TITULO) titulo, t.SITUACAO situacao, DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') prazo,
					COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) responsavel
				FROM ${PUB()}.projeto_tarefa t LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = t.RESPONSAVEL_ID
				WHERE t.CRM_TIPO = 'L' AND t.CRM_ID IN (${lista}) ORDER BY t.CRM_ID, t.FIM_PREVISTO, t.ID`)
			: [];
		const nomes = { A: 'A fazer', E: 'Em andamento', I: 'Impedida', R: 'Em revisão', C: 'Concluída', X: 'Cancelada' };
		// Tarefas antigas do desktop (crm_tarefa), só para consulta
		const antigas = await consultar(`SELECT t.LIG_ID_LEAD lead, TRIM(t.ASSUNTO) titulo, DATE_FORMAT(IF(t.VENCIMENTO > '1900-01-01', t.VENCIMENTO, NULL), '%Y-%m-%d') prazo,
				IF(t.ENCERRAMENTO > '1900-01-01', 'Encerrada', 'Aberta') situacao_nome, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) responsavel
			FROM ${PRI()}.crm_tarefa t LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = t.LIG_ID_COLABORADOR
			WHERE t.LIG_ID_LEAD IN (${lista}) ORDER BY t.LIG_ID_LEAD, t.VENCIMENTO, t.ID_TAREFA`).catch(() => []);
		r.tarefas = agruparPor([
			...novas.map((t) => ({ ...t, situacao_nome: nomes[t.situacao] || t.situacao || '' })),
			...antigas.map((t) => ({ ...t, antiga: true })),
		], 'lead');
	}
	if (compromissos) r.compromissos = await compromissosDoLead.deVarios(ids);
	if (indicacoes) {
		r.indicacoes = agruparPor(await consultar(`SELECT i.lig_id_lead lead, i.ID_LEAD codigo, TRIM(i.DESCRICAO) nome, TRIM(i.EMAIL) email,
				DATE_FORMAT(IF(i.DATA_CADASTRO > '1900-01-01', i.DATA_CADASTRO, NULL), '%Y-%m-%d') data_cadastro
			FROM ${PRI()}.crm_lead i WHERE i.lig_id_lead IN (${lista}) ORDER BY i.lig_id_lead, i.ID_LEAD`), 'lead');
	}
	return r;
}

/**
 * GET /crm_lead/relatorio (191.17) — os filtros e a ordem da listagem + notas=1, historico=1, tarefas=1, compromissos=1, indicacoes=1.
 * Até 3.000 leads; acima disso 422 pedindo para restringir os filtros.
 */
async function relatorio(req, res) {
	if (await regras.semPermissao(req, res, '17')) return;
	const q = req.query || {};
	try {
		const filtro = await lead.condicoes(q, req);
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${lead.ORIGEM()} ${filtro.sql}`, filtro.repl);
		if (Number(total) > LIMITE_RELATORIO) {
			const m = `O relatório aceita até ${LIMITE_RELATORIO.toLocaleString('pt-BR')} leads por vez e os filtros trouxeram ${Number(total).toLocaleString('pt-BR')}. Restrinja os filtros (período, evento, estratégia, responsáveis...) e gere de novo.`;
			return res.status(422).json({ message: m, erros: [m] });
		}
		const linhas = await consultar(`SELECT ${lead.CAMPOS()} FROM ${lead.ORIGEM()} ${filtro.sql} ORDER BY ${lead.ordenacao(q, [])}`, filtro.repl);
		const data = linhas.map((r) => ({
			...lead.paraLinha(r), cpf_cnpj: r.cpf_cnpj || '', cidade: r.cidade || '', uf: r.uf || '',
			indicado_por: r.indicado_por_nome || '', indicado_por_id: Number(r.indicado_por_id) || null, data_atribuicao: r.data_atribuicao || null,
		}));
		const pedir = { notas: sim(q.notas), historico: sim(q.historico), tarefas: sim(q.tarefas), compromissos: sim(q.compromissos), indicacoes: sim(q.indicacoes) };
		const b = await blocosDoRelatorio(data.map((r) => r.codigo), pedir);
		res.json({
			total: data.length,
			data: data.map((r) => ({
				...r,
				notas: pedir.notas ? b.notas[r.codigo] || [] : undefined,
				historico: pedir.historico ? b.historico[r.codigo] || [] : undefined,
				tarefas: pedir.tarefas ? b.tarefas[r.codigo] || [] : undefined,
				compromissos: pedir.compromissos ? b.compromissos[r.codigo] || [] : undefined,
				indicacoes: pedir.indicacoes ? b.indicacoes[r.codigo] || [] : undefined,
			})),
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error('Erro ao gerar o relatório de leads:', erro);
		res.status(500).json({ message: 'Erro ao gerar o relatório de leads.' });
	}
}

module.exports = { funil, relatorio, CARTOES_POR_FASE, LIMITE_RELATORIO };
