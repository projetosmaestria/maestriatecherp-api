const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const modulos = require('../../utils/modulos_cliente');
const parcelasContrato = require('../../services/vendas/contrato_parcelas');
const titulos = require('../../services/vendas/contrato_titulos');
const vigencia = require('../../services/vendas/contrato_vigencia');
const reajuste = require('../../services/vendas/contrato_reajuste');
const vendedoresPedido = require('../../services/vendas/comissao_motor/pedido_vendedores');
const vencimentos = require('../../utils/vencimento');
const {
	PERMISSAO, SITUACOES, LOG, consultar, executar, pode, semPermissao, agora, paraLatin1, dataBr, numero, arred,
	registroParaAcao, podeVer, gravarObservacao, permissaoConsulta, contratoFinalizado,
} = require('./pedido_venda').interno;

/*
 * Vendas > Contratos (cad_orca TIPO 4) do SAX Web: as ações próprias do contrato, sobre a mesma infraestrutura de
 * orçamentos e pedidos (listagem, leitura e gravação em pedido_venda*.js). Fonte das regras: SAX desktop,
 * VENDAS/forms_consulta/u_consultacontrato.pas (consulta e menu), VENDAS/CadOrcamentos.pas Tag 4 (cadastro) e
 * PEDAGOGICO/forms_cadastro/u_cancelamentocontrato.pas (cancelamento).
 *
 *   GET  /pedidos_venda/contratos/parametros               regras da tela (prazo de aviso, proporcional, títulos ao aprovar)
 *   POST /pedidos_venda/contratos/parcelas                 parcelas pela vigência e periodicidade (simulação, sem gravar)
 *   GET  /pedidos_venda/contratos/motivos_cancelamento     motivos do cadastro motivo_cancelamento_contrato
 *   POST /pedidos_venda/contratos/reajuste/previa          017.84  prévia do reajuste de vários contratos
 *   POST /pedidos_venda/contratos/reajuste                 017.84  grava o reajuste
 *   GET  /pedidos_venda/:id/contrato/titulos               parcelas com a situação do título
 *   GET  /pedidos_venda/:id/contrato/impressao             017.08/019.07  dados do PDF do contrato
 *   POST /pedidos_venda/:id/contrato/aprovar               017.26  aprova; títulos só com CRIAR_PARCELA_APROVAR_CONTRATO
 *   POST /pedidos_venda/:id/contrato/autorizar             017.11  Pedagógico: autoriza o pedido de faturamento (AI) e gera os títulos
 *   GET  /pedidos_venda/contratos/carne?ids=               017.08/019.07  Pedagógico: dados do carnê (parcelas em aberto)
 *   POST /pedidos_venda/:id/contrato/cancelar              019.25  motivo do cadastro, títulos em aberto, multa, CA
 *   POST /pedidos_venda/:id/contrato/adendo                017.12  adendo (CODIGO_ORCAMENTO_PAI), escolhendo o que copiar
 *   POST /pedidos_venda/:id/contrato/renovar               017.85  continuação para a nova vigência
 *   DELETE /pedidos_venda/:ids (pedido_venda.excluir)      017.07  exclusão de contratos tudo ou nada (excluir())
 *
 * Empresa Educação (empresas.SISTEMA = 'E', contrato pedagógico) e contrato com condições de parcelamento por item
 * (condicoes_orcamento) ficam só para consulta: o cadastro deles continua no SAX desktop. Exceções, com o módulo
 * Pedagógico: autorizar o pedido de faturamento, estornar (POST /pedidos_venda/:id/estornar, em pedido_venda.js) e o carnê.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => `${P()}_financeiro`;
const DATA_VAZIA = '1899-12-30';
const CAMINHO_017 = PERMISSAO.novo.caminho;
const CAMINHO_019 = PERMISSAO.estornar.caminho;

const ACOES = {
	duplicar: { codigo: '017.12', nome: 'Duplicar Contrato/Orçamento/O.S.', caminho: CAMINHO_017 },
	relatorios: { codigo: '017.08', nome: 'Relatórios', caminho: CAMINHO_017 },
	relatorios_finalizados: { codigo: '019.07', nome: 'Relatórios', caminho: CAMINHO_019 },
	// Funções novas do item 017 (SAX Web e desktop: scripts_banco/script_contratos.sql e PERMISSOES.xml)
	reajustar: { codigo: '017.84', nome: 'Reajustar contratos', caminho: CAMINHO_017 },
	renovar: { codigo: '017.85', nome: 'Renovar contratos', caminho: CAMINHO_017 },
	assinatura: { codigo: '017.86', nome: 'Enviar contrato para assinatura eletrônica', caminho: CAMINHO_017 },
};

const ROTULOS = {
	...LOG.rotulos, inicio_vigencia: 'Início da vigência', fim_vigencia: 'Fim da vigência', titulos: 'Títulos gerados', motivo_cancelamento: 'Motivo do cancelamento',
	multa: 'Multa', titulos_excluidos: 'Títulos excluídos', valor: 'Valor do contrato', percentual: 'Percentual', indice: 'Índice',
	parcelas: 'Parcelas', renovacao: 'Renovação', origem: 'Contrato de origem',
};

const sim = (v) => String(v ?? '').trim().toUpperCase() === 'S';
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01' ? String(v) : null);
const erro422 = (res, erros) => res.status(422).json({ message: `Corrija antes de continuar:<br>• ${erros.join('<br>• ')}`, erros });
const somarDias = (data, dias) => {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
};

/* ---------- parâmetros ---------- */

const cacheColunas = bancoEmpresa.porEmpresa(() => ({}));
async function colunasDe(tabela, banco = PRI()) {
	const chave = `${banco}.${tabela}`;
	const cache = cacheColunas();
	if (!cache[chave]) {
		const linhas = await consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela`, { banco, tabela });
		cache[chave] = new Set(linhas.map((l) => l.c));
	}
	return cache[chave];
}

/** Parâmetros que valem nos contratos (sistema: principal.parametros; empresa: principal.empresas). */
async function parametros(filial) {
	const colsSis = [...await colunasDe('parametros')];
	const querSis = ['PARCELA_PROPORCIONAL_CONTRATO', 'PRAZO_AVISO_VENCIMENTO_CONTRATO'].filter((c) => colsSis.includes(c));
	const [s] = querSis.length ? await consultar(`SELECT ${querSis.join(', ')} FROM ${PRI()}.parametros LIMIT 1`) : [{}];
	const colsEmp = [...await colunasDe('empresas')];
	const querEmp = ['CRIAR_PARCELA_APROVAR_CONTRATO', 'SISTEMA'].filter((c) => colsEmp.includes(c));
	let e = {};
	if (querEmp.length) {
		[e = {}] = Number(filial) > 0
			? await consultar(`SELECT ${querEmp.join(', ')} FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial: Number(filial) })
			: await consultar(`SELECT ${querEmp.join(', ')} FROM ${PRI()}.empresas ORDER BY FILIAL LIMIT 1`);
	}
	return {
		proporcional: sim((s || {}).PARCELA_PROPORCIONAL_CONTRATO),
		prazo_aviso: Number((s || {}).PRAZO_AVISO_VENCIMENTO_CONTRATO) || 30,
		criar_titulos_ao_aprovar: sim(e.CRIAR_PARCELA_APROVAR_CONTRATO),
		// Com o módulo Pedagógico os títulos saem ao autorizar o pedido de faturamento, não ao aprovar (popAprovarClick)
		pedagogico: await modulos.ativo('pedagogico'),
		educacao: String(e.SISTEMA || '').trim().toUpperCase() === 'E',
	};
}

// Com o módulo Pedagógico, autorizar, estornar, separar e o carnê valem também para eles
const MOTIVO_EDUCACAO = 'Contrato de empresa Educação (pedagógico): no MaestriaTech o cadastro dele só pode ser consultado; a edição continua no MaestriaTech desktop.';
const MOTIVO_CONDICOES = 'Este contrato tem condições de parcelamento por item (cadastradas no MaestriaTech desktop): no MaestriaTech o cadastro dele só pode ser consultado.';

/** Motivo de só consulta de cada linha da listagem (campo somente_consulta), para o menu não oferecer o que a API recusa. */
async function marcarSomenteConsulta(linhas) {
	if (!linhas.length) return linhas;
	const educacao = new Map();
	for (const f of new Set(linhas.map((l) => Number(l.filial)))) educacao.set(f, (await parametros(f)).educacao);
	const com = await consultar(`SELECT DISTINCT ORCAMENTO codigo FROM ${PRI()}.condicoes_orcamento WHERE ORCAMENTO IN (:ids)`, { ids: linhas.map((l) => Number(l.codigo)) }).catch(() => []);
	const condicoes = new Set(com.map((x) => Number(x.codigo)));
	return linhas.map((l) => ({ ...l, somente_consulta: educacao.get(Number(l.filial)) ? MOTIVO_EDUCACAO : condicoes.has(Number(l.codigo)) ? MOTIVO_CONDICOES : '' }));
}

/** Motivo de só consulta (empresa Educação ou condições de parcelamento por item) ou ''. */
async function somenteConsulta(codigo, filial) {
	const p = await parametros(filial);
	if (p.educacao) return MOTIVO_EDUCACAO;
	const [x] = await consultar(`SELECT COUNT(*) n FROM ${PRI()}.condicoes_orcamento WHERE ORCAMENTO = :codigo`, { codigo }).catch(() => [{ n: 0 }]);
	if (Number(x && x.n) > 0) return MOTIVO_CONDICOES;
	return '';
}

/* ---------- leitura ---------- */

/** Registro da rota (contrato visível, com a consulta da fase); responde 404/403/409 e devolve null. */
async function contratoDaRota(req, res, transaction) {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const r = codigo ? await registroParaAcao(codigo, transaction) : null;
	if (!r || !(await podeVer(req, r))) { res.status(404).json({ message: 'Contrato não encontrado.' }); return null; }
	if (String(r.tipo) !== '4') { res.status(409).json({ message: `O registro ${codigo} não é um contrato.` }); return null; }
	const consulta = permissaoConsulta(r);
	if (!(await pode(consulta, req))) { semPermissao(res, 'consultar contratos de venda', consulta); return null; }
	return r;
}

/** Bloco "contrato" do GET /pedidos_venda/:id (formulário e visualização). */
async function dadosDoContrato(codigo, c) {
	const [d] = await consultar(`
		SELECT IF(c.INICIO_VIGENCIA > '1900-01-01', DATE_FORMAT(c.INICIO_VIGENCIA, '%Y-%m-%d'), NULL) inicio_vigencia,
		       IF(c.FIM_VIGENCIA > '1900-01-01', DATE_FORMAT(c.FIM_VIGENCIA, '%Y-%m-%d'), NULL) fim_vigencia,
		       c.FORMA_PAGTO_CONTRATO periodicidade, IF(c.DIA_INTERVALO = 'D', c.INTERVALO_PARCELAS, NULL) dia_vencimento,
		       c.DIA_LIMITE_PARCELAS_CONTRATO dia_limite, c.DESC_CONTR desconto_vencimento,
		       IF(c.DATA_FECHAMENTO_CONTRATO > '1900-01-01', DATE_FORMAT(c.DATA_FECHAMENTO_CONTRATO, '%Y-%m-%d'), NULL) data_fechamento,
		       NULLIF(c.CLIENTE_FINANC, 0) cliente_financeiro_codigo, TRIM(f.NOME) cliente_financeiro_nome,
		       NULLIF(c.CODIGO_RESPONSAVEL_FINANCEIRO, 0) responsavel_codigo, TRIM(rf.NOME) responsavel_nome,
		       TRIM(c.REPRESENT_LEGAL) represent_legal, TRIM(c.CPF_REPRES) cpf_repres, TRIM(c.RG_REPRES) rg_repres,
		       TRIM(c.TESTEMUNHA_1) testemunha_1, TRIM(c.CPF_TEST_1) cpf_test_1, TRIM(c.RG_TEST_1) rg_test_1,
		       TRIM(c.TESTEMUNHA_2) testemunha_2, TRIM(c.CPF_TEST_2) cpf_test_2, TRIM(c.RG_TEST_2) rg_test_2,
		       NULLIF(c.CODIGO_ORCAMENTO_PAI, 0) contrato_pai, NULLIF(c.ASSINATURA_ORIGEM_ID, 0) renovado_de, c.STATUS_RENOVACAO_CONTRATO renovacao,
		       IF(c.ULTIMO_REAJUSTE > '1900-01-01', DATE_FORMAT(c.ULTIMO_REAJUSTE, '%Y-%m-%d'), NULL) ultimo_reajuste
		  FROM ${PRI()}.cad_orca c
		  LEFT JOIN ${PUB()}.cad_clie f ON f.CODIGO = c.CLIENTE_FINANC AND c.CLIENTE_FINANC > 0
		  LEFT JOIN ${PUB()}.cad_clie rf ON rf.CODIGO = c.CODIGO_RESPONSAVEL_FINANCEIRO
		 WHERE c.CODIGO = :codigo`, { codigo });
	const [adendos, renovacoes, listaTitulos, cancelamento] = await Promise.all([
		consultar(`SELECT CODIGO codigo, SITUACAO situacao, TOTAL_GERAL total, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') data FROM ${PRI()}.cad_orca WHERE CODIGO_ORCAMENTO_PAI = :codigo ORDER BY CODIGO`, { codigo }),
		consultar(`SELECT CODIGO codigo, SITUACAO situacao FROM ${PRI()}.cad_orca WHERE ASSINATURA_ORIGEM_ID = :codigo AND TIPO = '4' ORDER BY CODIGO`, { codigo }),
		titulos.listar(codigo),
		consultar(`
			SELECT DATE_FORMAT(m.DATA, '%Y-%m-%d') data, CONVERT(m.MOTIVO USING utf8) motivo, TRIM(mc.MOTIVO) motivo_cadastro
			  FROM ${PRI()}.motivo_can_contrato m
			  LEFT JOIN ${PRI()}.motivo_cancelamento_contrato mc ON mc.ID_MOTIVO_CANCELAMENTO_CONTRATO = m.LIG_ID_MOTIVO_CANCELAMENTO_CONTRATO
			 WHERE m.LIG_ID_CONTRATO = :codigo ORDER BY m.ID_MOTIVO_CAN_CONTRATO DESC LIMIT 1`, { codigo }).catch(() => []),
	]);
	const p = await parametros(c.filial);
	return {
		...d,
		dia_vencimento: d.dia_vencimento ? Number(d.dia_vencimento) : null,
		// Quinzenal: o segundo dia não é gravado (nem no desktop); vem dos vencimentos das parcelas
		dia_vencimento_2: String(d.periodicidade) === 'Q'
			? parcelasContrato.segundoDia(listaTitulos.map((p) => Number(String(p.vencimento || '').slice(8, 10))), d.dia_vencimento)
			: null,
		dia_limite: d.dia_limite ? Number(d.dia_limite) : null,
		desconto_vencimento: numero(d.desconto_vencimento),
		adendos: adendos.map((a) => ({ ...a, total: numero(a.total) })),
		renovado_para: renovacoes.length ? Number(renovacoes[renovacoes.length - 1].codigo) : null,
		titulos: listaTitulos,
		cancelamento: cancelamento[0] || null,
		vigencia: vigencia.linha({ ...d, situacao: c.situacao, prazo_aviso: p.prazo_aviso }, agora().data),
		parametros: p,
		somente_consulta: await somenteConsulta(codigo, c.filial),
		assinatura: await require('./contrato_assinatura').situacaoAtual(codigo).catch(() => null),
	};
}

/** Bloco extra da prévia (GET /pedidos_venda/:id/resumo) para contratos. */
async function blocoResumo(codigo, situacao, filial) {
	const dados = await dadosDoContrato(codigo, { situacao, filial });
	const { parametros: _p, ...resto } = dados;
	return resto;
}

/* ---------- regras e simulação ---------- */

/** GET /pedidos_venda/contratos/parametros?filial= */
module.exports.parametrosTela = async function (req, res) {
	try {
		const filial = parseInt(helper.verificarDecodificarPk(req.query.filial), 10) || 0;
		const p = await parametros(filial);
		const permissoes = {};
		for (const [k, perm] of Object.entries({ ...ACOES, aprovar: PERMISSAO.aprovar_contrato, cancelar: PERMISSAO.cancelar, finalizar: PERMISSAO.aprovar,
			reprovar: PERMISSAO.reprovar, excluir: PERMISSAO.excluir, status: PERMISSAO.alterar_status_contrato })) {
			permissoes[k] = await pode(perm, req);
		}
		res.json({ ...p, periodicidades: parcelasContrato.NOMES_PERIODO, permissoes });
	} catch (erro) {
		console.error('Erro ao ler parâmetros de contratos:', erro);
		res.status(500).json({ message: 'Erro ao ler os parâmetros de contratos.' });
	}
};

/** POST /pedidos_venda/contratos/parcelas { inicio, fim, periodicidade, dia, dia2, dia_limite, valor, tipo_receb, filial } */
module.exports.simularParcelas = async function (req, res) {
	try {
		const b = req.body || {};
		const p = await parametros(parseInt(b.filial, 10) || 0);
		const r = parcelasContrato.gerar({
			inicio: b.inicio, fim: b.fim, periodicidade: b.periodicidade, dia: b.dia, dia2: b.dia2, diaLimite: b.dia_limite,
			valor: Number(b.valor) || 0, proporcional: p.proporcional, tipoRecebimento: b.tipo_receb,
		});
		if (r.erros.length) return erro422(res, r.erros);
		res.json({ parcelas: r.parcelas, proporcional: p.proporcional, total: arred(r.parcelas.reduce((s, x) => s + x.valor, 0)) });
	} catch (erro) {
		console.error('Erro ao simular parcelas do contrato:', erro);
		res.status(500).json({ message: 'Erro ao gerar as parcelas.' });
	}
};

/** GET /pedidos_venda/contratos/motivos_cancelamento */
module.exports.motivosCancelamento = async function (req, res) {
	try {
		const linhas = await consultar(`SELECT ID_MOTIVO_CANCELAMENTO_CONTRATO codigo, TRIM(MOTIVO) descricao FROM ${PRI()}.motivo_cancelamento_contrato WHERE TRIM(COALESCE(MOTIVO, '')) <> '' ORDER BY MOTIVO`);
		res.json({ data: linhas });
	} catch (erro) {
		console.error('Erro ao listar motivos de cancelamento de contrato:', erro);
		res.status(500).json({ message: 'Erro ao carregar os motivos de cancelamento.' });
	}
};

/** GET /pedidos_venda/:id/contrato/titulos */
module.exports.titulos = async function (req, res) {
	try {
		const r = await contratoDaRota(req, res);
		if (!r) return;
		res.json({ data: await titulos.listar(r.codigo) });
	} catch (erro) {
		console.error('Erro ao listar títulos do contrato:', erro);
		res.status(500).json({ message: 'Erro ao carregar os títulos do contrato.' });
	}
};

/* ---------- aprovar ---------- */

/**
 * POST /pedidos_venda/:id/contrato/aprovar { plano } — como o "Aprovar" da consulta do desktop (u_consultacontrato.pas
 * popAprovarClick:1929): o contrato continua em aberto (SITUACAO 'EA'; converter em pedido é o Finalizar) e, com
 * CRIAR_PARCELA_APROVAR_CONTRATO = S na empresa, cada parcela gera o título a receber (com o módulo Pedagógico, só ao
 * autorizar o pedido de faturamento, como o desktop). Diferente do desktop: confere a
 * situação de origem (só EA), não repete títulos (parcela que já tem título não gera outro; tudo gerado = 409) e grava
 * tudo numa transação, com a observação "Contrato aprovado" e a auditoria.
 */
module.exports.aprovar = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO.aprovar_contrato, req))) return semPermissao(res, 'aprovar contratos', PERMISSAO.aprovar_contrato);
		const r = await contratoDaRota(req, res);
		if (!r) return;
		const bloqueio = await somenteConsulta(r.codigo, r.filial);
		if (bloqueio) return res.status(409).json({ message: bloqueio });
		const p = await parametros(r.filial);
		const plano = parseInt(helper.verificarDecodificarPk((req.body || {}).plano), 10) || 0;
		if (plano) {
			const [x] = await consultar(`SELECT 1 ok FROM ${PRI()}.plano_financeiro WHERE CODIGO = :plano`, { plano });
			if (!x) return erro422(res, [`O plano financeiro ${plano} não existe.`]);
		}
		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const resultado = await db_principal.transaction(async (transaction) => {
			const atual = await registroParaAcao(r.codigo, transaction);
			if (atual.situacao !== 'EA') return { status: 409, message: `Só contrato em aberto pode ser aprovado: o contrato ${r.codigo} está ${String(SITUACOES[atual.situacao] || atual.situacao).toLowerCase()}. Atualize a tela.` };
			const [{ n }] = await consultar(`SELECT COUNT(*) n FROM ${PRI()}.par_orca WHERE ORCAMENTO = :codigo`, { codigo: r.codigo }, transaction);
			if (!Number(n)) return { status: 422, message: `O contrato ${r.codigo} não tem parcelas: gere as parcelas no cadastro antes de aprovar.` };
			let gerados = [];
			if (p.criar_titulos_ao_aprovar && !p.pedagogico) {
				const g = await titulos.gerar(r.codigo, { plano, usuario }, transaction);
				if (!g.gerados.length) return { status: 409, message: `Os títulos do contrato ${r.codigo} já foram gerados (${g.jaTinham}). Nada foi repetido.` };
				gerados = g.gerados;
			}
			await gravarObservacao(r.codigo, usuario, `Contrato aprovado pelo MaestriaTech${gerados.length ? ` - ${gerados.length} título(s) a receber gerado(s)` : ''}`, quando, transaction);
			return { status: 200, gerados };
		});
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		await auditoria.registrar(req, {
			...LOG, rotulos: ROTULOS, entidade: 'Contrato', registroId: r.codigo, acao: 'A',
			antes: { titulos: '' }, depois: { titulos: resultado.gerados.map((t) => t.documento).join(', ') || (p.pedagogico ? 'Não gerados (saem ao autorizar o pedido de faturamento)' : 'Não gerados (parâmetro da empresa)') },
			descricao: `APROVAÇÃO DE CONTRATO - Cód.: ${r.codigo}`,
		});
		const msg = resultado.gerados.length
			? `Contrato ${r.codigo} aprovado: ${resultado.gerados.length} título(s) a receber gerado(s).`
			: p.pedagogico ? `Contrato ${r.codigo} aprovado. Os títulos a receber são gerados em "Autorizar pedido de faturamento".`
				: `Contrato ${r.codigo} aprovado. Os títulos não foram gerados: a empresa não está com "Criar parcelas ao aprovar contrato" (Empresas > Parâmetros da empresa > Regras das telas > Contratos).`;
		res.json({ message: msg, codigo: r.codigo, titulos: resultado.gerados });
	} catch (erro) {
		console.error('Erro ao aprovar contrato:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao aprovar o contrato. Nada foi gravado.' });
	}
};

/* ---------- autorizar o pedido de faturamento e carnê (módulo Pedagógico) ---------- */

const SEM_PEDAGOGICO = 'Esta ação é do módulo Pedagógico, que não está ativo nesta empresa.';

/**
 * POST /pedidos_venda/:id/contrato/autorizar { plano } — "Autorizar pedido de faturamento" da consulta do desktop
 * (u_consultacontrato.pas MenuPedidoFaturamentoClick:2187 e MovPedidoFaturamento:1976): o contrato em aberto vira pedido
 * (AI, com a data e a hora) e, com CRIAR_PARCELA_APROVAR_CONTRATO = S, cada parcela sem título gera o seu, com o plano e
 * o centro de custo da condição dela. Vale também para o contrato pedagógico que é só consulta no SAX Web. Diferente do
 * desktop: exige permissão (017.11 Finalizar), só parte de "em aberto" (o desktop autorizava até reprovado), não repete
 * títulos e grava tudo numa transação.
 */
module.exports.autorizar = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO.aprovar, req))) return semPermissao(res, 'autorizar o pedido de faturamento de contratos', PERMISSAO.aprovar);
		const r = await contratoDaRota(req, res);
		if (!r) return;
		const p = await parametros(r.filial);
		if (!p.pedagogico) return res.status(409).json({ message: SEM_PEDAGOGICO });
		const plano = parseInt(helper.verificarDecodificarPk((req.body || {}).plano), 10) || 0;
		if (plano) {
			const [x] = await consultar(`SELECT 1 ok FROM ${PRI()}.plano_financeiro WHERE CODIGO = :plano`, { plano });
			if (!x) return erro422(res, [`O plano financeiro ${plano} não existe.`]);
		}
		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const resultado = await db_principal.transaction(async (transaction) => {
			const atual = await registroParaAcao(r.codigo, transaction);
			if (atual.situacao !== 'EA') return { status: 409, message: `Só contrato em aberto pode ser autorizado: o contrato ${r.codigo} está ${String(SITUACOES[atual.situacao] || atual.situacao).toLowerCase()}. Atualize a tela.` };
			const [{ n }] = await consultar(`SELECT COUNT(*) n FROM ${PRI()}.par_orca WHERE ORCAMENTO = :codigo`, { codigo: r.codigo }, transaction);
			if (!Number(n)) return { status: 422, message: `O contrato ${r.codigo} não tem parcelas: gere as parcelas no cadastro antes de autorizar.` };
			const g = p.criar_titulos_ao_aprovar ? await titulos.gerar(r.codigo, { plano, usuario }, transaction) : { gerados: [], jaTinham: 0 };
			await executar(`UPDATE ${PRI()}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora WHERE CODIGO = :codigo AND SITUACAO = 'EA'`,
				{ data: quando.data, hora: quando.hora, codigo: r.codigo }, transaction);
			await gravarObservacao(r.codigo, usuario, `Pedido de faturamento autorizado pelo MaestriaTech${g.gerados.length ? ` - ${g.gerados.length} título(s) a receber gerado(s)` : ''}`, quando, transaction);
			return { status: 200, ...g };
		});
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		await auditoria.registrar(req, {
			...LOG, rotulos: ROTULOS, entidade: 'Contrato', registroId: r.codigo, acao: 'A',
			antes: { situacao: SITUACOES.EA, data_pedido: dataBr(r.data_pedido), titulos: '' },
			depois: { situacao: SITUACOES.AI, data_pedido: dataBr(quando.data), titulos: resultado.gerados.map((t) => t.documento).join(', ') || (resultado.jaTinham ? 'Já gerados antes' : 'Não gerados (parâmetro da empresa)') },
			descricao: `PEDIDO DE FATURAMENTO AUTORIZADO - Contrato: ${r.codigo}`,
		});
		const titulosMsg = resultado.gerados.length ? `${resultado.gerados.length} título(s) a receber gerado(s).`
			: resultado.jaTinham ? 'Os títulos já tinham sido gerados e não foram repetidos.'
				: 'Os títulos não foram gerados: a empresa não está com "Criar parcelas ao aprovar contrato" (Empresas > Parâmetros da empresa > Regras das telas > Contratos).';
		res.json({ message: `Pedido de faturamento do contrato ${r.codigo} autorizado. ${titulosMsg}`, codigo: r.codigo, situacao: 'AI', titulos: resultado.gerados });
	} catch (erro) {
		console.error('Erro ao autorizar o pedido de faturamento do contrato:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao autorizar o pedido de faturamento. Nada foi gravado.' });
	}
};

const LIMITE_CARNE = 10;

/**
 * GET /pedidos_venda/contratos/carne?ids=1,2 — dados do "Carnê de pagamento" (relatorioCarneAlunos.fr3): os títulos das
 * parcelas sem nada pago, com aluno, responsável, vencimento, valor e bônus de pontualidade, e a empresa do contrato (o
 * desktop usava a empresa em que o usuário entrou). Título agrupado em outro fica fora: a cobrança é a do agrupamento.
 */
module.exports.carne = async function (req, res) {
	try {
		const ids = [...new Set(String(req.query.ids || '').split(',').map((x) => Number(helper.verificarDecodificarPk(x.trim())) || 0).filter((x) => x > 0))];
		if (!ids.length) return erro422(res, ['Escolha os contratos do carnê.']);
		if (ids.length > LIMITE_CARNE) return erro422(res, [`Imprima o carnê de até ${LIMITE_CARNE} contratos por vez (foram escolhidos ${ids.length}).`]);
		if (!(await modulos.ativo('pedagogico'))) return res.status(409).json({ message: SEM_PEDAGOGICO });
		for (const codigo of ids) {
			const r = await registroParaAcao(codigo);
			if (!r || String(r.tipo) !== '4' || !(await podeVer(req, r))) return res.status(404).json({ message: `Contrato ${codigo} não encontrado.` });
			const consulta = permissaoConsulta(r);
			if (!(await pode(consulta, req))) return semPermissao(res, 'consultar contratos de venda', consulta);
			const perm = contratoFinalizado(r) ? ACOES.relatorios_finalizados : ACOES.relatorios;
			if (!(await pode(perm, req))) return semPermissao(res, 'imprimir o carnê de pagamento dos contratos', perm);
		}
		const [cabecalhos, parcelas] = await Promise.all([
			consultar(`
				SELECT c.CODIGO codigo, c.FILIAL filial, IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) aprovado,
				       TRIM(cl.NOME) aluno, TRIM(rf.NOME) responsavel, TRIM(e.RAZAO_SOCIAL) empresa, TRIM(e.CNPJ) empresa_cnpj,
				       TRIM(e.ENDERECO) empresa_endereco, TRIM(e.NUMERO) empresa_numero, TRIM(e.CIDADE) empresa_cidade, TRIM(e.ESTADO) empresa_uf
				  FROM ${PRI()}.cad_orca c
				  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
				  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
				  LEFT JOIN ${PUB()}.cad_clie rf ON rf.CODIGO = c.CODIGO_RESPONSAVEL_FINANCEIRO
				 WHERE c.CODIGO IN (:ids)`, { ids }),
			consultar(`
				SELECT p.ORCAMENTO contrato, TRIM(t.DOCUMENTO) documento, t.PARCELA parcela, t.VALOR valor, DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') vencimento, -- baixas-somente-leitura
				       t.VALORDESCONTOPONTUALIDADE bonus, TRIM(r.NOME) tipo_recebimento
				  FROM ${FIN()}.ct_receb t
				  JOIN ${PRI()}.par_orca p ON p.CODIGO = t.PARCELA_ID
				  LEFT JOIN ${FIN()}.tip_rece r ON r.CODIGO = t.TIPO_RECEBIMENTO
				 WHERE p.ORCAMENTO IN (:ids) AND NOT (t.VALOR_PAGO > 0) AND NOT (IFNULL(t.AGRUP_DESTINO, 0) > 0)
				 ORDER BY p.ORCAMENTO, t.VENCIMENTO, t.PARCELA`, { ids }),
		]);
		const contratos = ids.map((codigo) => {
			const c = cabecalhos.find((x) => Number(x.codigo) === codigo) || { codigo };
			return {
				...c,
				parcelas: parcelas.filter((x) => Number(x.contrato) === codigo).map((x) => {
					// Total pelo documento (000000123/02-12): a matrícula e as mensalidades têm contagens separadas
					const doc = /\/(\d+)-(\d+)$/.exec(x.documento || '');
					return { documento: x.documento, parcela: doc ? Number(doc[1]) : Number(x.parcela), total: doc ? Number(doc[2]) : null, vencimento: x.vencimento, valor: numero(x.valor), bonus: numero(x.bonus), tipo_recebimento: x.tipo_recebimento || '' };
				}),
			};
		});
		const vazios = contratos.filter((c) => !c.parcelas.length).map((c) => c.codigo);
		if (vazios.length === contratos.length) {
			return res.status(422).json({ message: `${vazios.length === 1 ? `O contrato ${vazios[0]} não tem` : 'Os contratos escolhidos não têm'} parcelas em aberto com título a receber. Os títulos são gerados em "Autorizar pedido de faturamento".` });
		}
		res.json({ contratos: contratos.filter((c) => c.parcelas.length), sem_parcelas: vazios });
	} catch (erro) {
		console.error('Erro ao montar o carnê dos contratos:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao montar o carnê de pagamento.' });
	}
};

/* ---------- cancelar ---------- */

/**
 * POST /pedidos_venda/:id/contrato/cancelar { motivo_id, motivo, data, plano, multa: { valor, vencimento, tipo_receb, parcelas } }
 * Como o cancelamento do desktop (u_cancelamentocontrato.pas btnGravarClick:449-790), numa transação: apaga os títulos
 * do contrato sem nada pago (os pagos ou parciais ficam), grava motivo_can_contrato, inclui os títulos da multa
 * (documento C000000123/01-02, plano financeiro escolhido), registra na auditoria do cliente e SEMPRE marca CA (o
 * desktop só marcava com o parâmetro pedagógico). Título em remessa, com boleto registrado no banco ou agrupado impede
 * (409 com a lista; o desktop apagava sem conferir). Os títulos da multa levam o vendedor do contrato.
 */
module.exports.cancelar = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO.cancelar, req))) return semPermissao(res, 'cancelar contratos', PERMISSAO.cancelar);
		const r = await contratoDaRota(req, res);
		if (!r) return;
		const bloqueio = await somenteConsulta(r.codigo, r.filial);
		if (bloqueio) return res.status(409).json({ message: bloqueio });
		const b = req.body || {};
		const erros = [];
		const motivoId = parseInt(b.motivo_id, 10) || 0;
		const texto = String(b.motivo || '').trim().slice(0, 500);
		const data = dataIso(b.data) || agora().data;
		const plano = parseInt(helper.verificarDecodificarPk(b.plano), 10) || 0;
		let motivoCadastro = null;
		if (!motivoId) erros.push('Escolha o motivo do cancelamento.');
		else {
			[motivoCadastro] = await consultar(`SELECT TRIM(MOTIVO) d FROM ${PRI()}.motivo_cancelamento_contrato WHERE ID_MOTIVO_CANCELAMENTO_CONTRATO = :id`, { id: motivoId });
			if (!motivoCadastro) erros.push(`O motivo ${motivoId} não existe no cadastro de motivos de cancelamento de contrato.`);
		}
		if (!plano) erros.push('Escolha o plano financeiro (centro de custo do cancelamento).');
		else {
			const [x] = await consultar(`SELECT 1 ok FROM ${PRI()}.plano_financeiro WHERE CODIGO = :plano`, { plano });
			if (!x) erros.push(`O plano financeiro ${plano} não existe.`);
		}
		const m = b.multa && numero(b.multa.valor) > 0 ? {
			valor: arred(numero(b.multa.valor)), vencimento: dataIso(b.multa.vencimento), tipo_receb: parseInt(b.multa.tipo_receb, 10) || 0,
			parcelas: Math.min(Math.max(parseInt(b.multa.parcelas, 10) || 1, 1), 24),
		} : null;
		if (m) {
			if (!m.vencimento) erros.push('Informe o vencimento da multa.');
			else if (vencimentos.erro(m.vencimento)) erros.push(`Multa: ${vencimentos.erro(m.vencimento)}`);
			if (!m.tipo_receb) erros.push('Escolha o tipo de recebimento da multa.');
			else {
				const [x] = await consultar(`SELECT 1 ok FROM ${FIN()}.tip_rece WHERE CODIGO = :t`, { t: m.tipo_receb });
				if (!x) erros.push(`O tipo de recebimento ${m.tipo_receb} não existe.`);
			}
		}
		if (erros.length) return erro422(res, erros);

		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const resultado = await db_principal.transaction(async (transaction) => {
			const atual = await registroParaAcao(r.codigo, transaction);
			if (atual.situacao === 'CA') return { status: 409, message: `O contrato ${r.codigo} já está cancelado.` };
			const t = await titulos.abertos(r.codigo, transaction);
			// Em aberto: só com títulos a receber (gerados ao aprovar). O desktop não cancela contrato em aberto ("contrato
			// que não foi aprovado"); no SAX Web o Aprovar mantém EA e gera os títulos, então eles é que contam. Aprovado
			// numa empresa sem "Criar parcelas ao aprovar contrato" fica sem títulos: não há o que cancelar.
			if (atual.situacao === 'EA' && !t.emAberto.length && !t.baixados.length && !t.impedem.length) {
				return { status: 409, message: `O contrato ${r.codigo} está em aberto e não tem títulos a receber, então não há o que cancelar: para desistir dele use Reprovar ou Excluir.` };
			}
			if (!['EA', 'AI', 'AP', 'FP'].includes(atual.situacao)) {
				return { status: 409, message: `O contrato ${r.codigo} está ${String(SITUACOES[atual.situacao] || atual.situacao).toLowerCase()} e não pode ser cancelado.` };
			}
			if (t.impedem.length) {
				return { status: 409, message: `Nenhum título foi excluído e o contrato não foi cancelado:<br>• ${titulos.textoImpedem(t.impedem)}<br>Resolva esses títulos antes (remessa, boleto no banco ou agrupamento).`, bloqueados: t.impedem.map((x) => ({ codigo: x.documento, motivo: x.motivo })) };
			}
			await titulos.excluirAbertos(t.emAberto.map((x) => Number(x.codigo)), transaction);
			await executar(`
				INSERT INTO ${PRI()}.motivo_can_contrato (LIG_ID_USUARIO, LIG_ID_CONTRATO, LIG_ID_MOTIVO_CANCELAMENTO_CONTRATO, DATA, HORA, MOTIVO)
				VALUES (:usuario, :codigo, :motivo, :data, :hora, :texto)`,
			{ usuario, codigo: r.codigo, motivo: motivoId, data, hora: quando.hora, texto: `${motivoId}/${motivoCadastro.d}${texto ? ` - ${texto}` : ''}` }, transaction);
			const multas = [];
			if (m) {
				const [c] = await consultar(`SELECT FILIAL filial, CLIENTE cliente, CLIENTE_FINANC cf, VENDEDOR vendedor FROM ${PRI()}.cad_orca WHERE CODIGO = :codigo`, { codigo: r.codigo }, transaction);
				const valorParcela = arred(m.valor / m.parcelas);
				for (let i = 0; i < m.parcelas; i++) {
					const valor = i === m.parcelas - 1 ? arred(m.valor - valorParcela * (m.parcelas - 1)) : valorParcela;
					const vencimento = i === 0 ? m.vencimento : parcelasContrato.somarMeses(m.vencimento, i);
					const documento = `C${titulos.documento(r.codigo, i + 1, m.parcelas)}`;
					// Vendedor do contrato (o desktop gravava o usuário logado: CAD.Tag)
					const id = await titulos.incluirAvulso({
						filial: c.filial, cliente: numero(c.cf) > 0 ? c.cf : c.cliente, valor, vencimento, tipo_receb: m.tipo_receb, plano,
						historico: `Contrato..: ${r.codigo} - multa do cancelamento`, documento, parcela: i + 1, vendedor: c.vendedor,
					}, transaction);
					multas.push({ codigo: id, documento, valor, vencimento });
				}
			}
			await executar(`UPDATE ${PRI()}.cad_orca SET SITUACAO = 'CA', DATA_CANCELAMENTO = :data WHERE CODIGO = :codigo`, { data, codigo: r.codigo }, transaction);
			await gravarObservacao(r.codigo, usuario, `Motivo do cancelamento : ${motivoCadastro.d}${texto ? ` - ${texto}` : ''}`, quando, transaction);
			// Auditoria do cliente (cad_clie_auditoria), como o desktop
			const cols = await colunasDe('cad_clie_auditoria', PUB());
			if (cols.size) {
				await executar(`
					INSERT INTO ${PUB()}.cad_clie_auditoria (LIG_ID_CLIENTE, LIG_ID_USUARIO, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
					SELECT CLIENTE, :usuario, 'True', 'CANCELAMENTO DE CONTRATO', :mensagem, :data, :hora FROM ${PRI()}.cad_orca WHERE CODIGO = :codigo`,
				{
					usuario, data: quando.data, hora: quando.hora, codigo: r.codigo,
					mensagem: paraLatin1(`Efetuado o cancelamento do contrato: ${r.codigo} e excluidas as parcelas em aberto: ${t.emAberto.map((x) => `${x.documento} VENCIMENTO: ${dataBr(x.vencimento)} VALOR: ${numero(x.valor).toFixed(2)}`).join('; ') || 'nenhuma'}`),
				}, transaction);
			}
			return { status: 200, excluidos: t.emAberto, mantidos: t.baixados, multas, situacao: atual.situacao };
		});
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message, ...(resultado.bloqueados ? { bloqueados: resultado.bloqueados } : {}) });
		await auditoria.registrar(req, {
			...LOG, rotulos: ROTULOS, entidade: 'Contrato', registroId: r.codigo, acao: 'A',
			antes: { situacao: SITUACOES[resultado.situacao], motivo_cancelamento: '', titulos_excluidos: '', multa: '' },
			depois: {
				situacao: SITUACOES.CA, motivo_cancelamento: `${motivoCadastro.d}${texto ? ` - ${texto}` : ''}`,
				titulos_excluidos: resultado.excluidos.map((x) => x.documento).join(', '), multa: resultado.multas.map((x) => `${x.documento} ${x.valor.toFixed(2)}`).join(', '),
			},
			descricao: `CANCELAMENTO DE CONTRATO - Cód.: ${r.codigo}`,
		});
		const partes = [`Contrato ${r.codigo} cancelado.`];
		if (resultado.excluidos.length) partes.push(`${resultado.excluidos.length} título(s) em aberto excluído(s).`);
		if (resultado.mantidos.length) partes.push(`${resultado.mantidos.length} título(s) já pago(s) ou parcial(is) mantido(s).`);
		if (resultado.multas.length) partes.push(`Multa: ${resultado.multas.length} título(s) gerado(s).`);
		res.json({ message: partes.join(' '), codigo: r.codigo, excluidos: resultado.excluidos.length, multas: resultado.multas });
	} catch (erro) {
		console.error('Erro ao cancelar contrato:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao cancelar o contrato. Nada foi gravado.' });
	}
};

/* ---------- cópia (adendo e renovação) ---------- */

// Cabeçalho copiado no adendo e na renovação (o resto recomeça com o padrão do banco)
const COPIA = [
	'FILIAL', 'SERIE', 'CLIENTE', 'CEP_CLI', 'ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI', 'CIDADE_CLI', 'ESTADO_CLI', 'CODIGO_IBGE_CLI',
	'DEPART', 'TOTAL_PRODUTOS', 'TOTAL_SERVICOS', 'DESC_PROD', 'DESC_SERV', 'TRIBUTOS', 'BASE_ICMS_SUB', 'VALOR_ICMS_SUB', 'VALOR_ICMS_REC', 'BASE_IPI',
	'TOTAL_IPI', 'SUBTR_ISSQN', 'ISSQN', 'SUBTR_INSS', 'INSS', 'IRRF', 'ADIC_FINANCEIRO', 'TOTAL_GERAL', 'FORMA_PAGAMENTO', 'VENDEDOR', 'CONTATO',
	'TABELA', 'DATA_REFER', 'DIAS_PRIMEIRA', 'INTERVALO_PARCELAS', 'DIA_INTERVALO', 'FRETE', 'SETOR', 'TIPO', 'TIPO_PEDIDO', 'TABELA_PRECO_ID',
	'INDICADOR_PRESENCA', 'CONSUMIDOR_FINAL', 'TRANSACAO', 'PER_DESCONTO_PRODUTO', 'PER_DESCONTO_SERVICO', 'ID_PROJETO', 'ID_ATIVIDADE',
	// Contrato
	'INICIO_VIGENCIA', 'FIM_VIGENCIA', 'FORMA_PAGTO_CONTRATO', 'DIA_LIMITE_PARCELAS_CONTRATO', 'DESC_CONTR', 'CLIENTE_FINANC',
	'CODIGO_RESPONSAVEL_FINANCEIRO', 'COM_CONTRATO', 'COM_CORTESIA', 'COM_GARANTIA', 'CONTRATO_SOLICITANTE', 'CONFIG_IMPRES_H', 'CONFIG_IMPRES_M', 'CONFIG_IMPRES_T',
];
const PARTES_CONTRATO = ['REPRESENT_LEGAL', 'CPF_REPRES', 'RG_REPRES', 'TESTEMUNHA_1', 'CPF_TEST_1', 'RG_TEST_1', 'TESTEMUNHA_2', 'CPF_TEST_2', 'RG_TEST_2'];
const TEXTOS = ['OBSERVACOES', 'OBSERVACOES2'];
const ITENS = [
	['pro_orca', ['QTDE_SEPARADA', 'QTDE_MOV', 'QTDE_FATURADA', 'ORDEM_COMPRA', 'ITEM_ORDEM_COMPRA', 'PRODUTO_ENTREGUE']],
	['ser_orca', ['QTDE_MOV', 'QTDE_FATURADA', 'DATA_REVISAO']],
	['grad_orca', ['QTDE_FATURADA']], ['comp_orca', []], ['carac_orca', []], ['vend_orca', []],
];

/** Copia o cabeçalho do contrato `origem` para um novo registro em aberto; devolve o código novo. */
async function copiarCabecalho(origem, { partes = true, textos = true, fixos = {} }, transaction) {
	const colunas = await colunasDe('cad_orca');
	const quando = agora();
	const copiar = [...COPIA, ...(partes ? PARTES_CONTRATO : []), ...(textos ? TEXTOS : [])].filter((c) => colunas.has(c) && !(c in fixos));
	const valores = {
		DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora, SITUACAO: 'EA', SIT_SEPAR: 'N', DATA_PEDIDO: DATA_VAZIA, HORA_PEDIDO: '00:00:00',
		DATA_APROV: DATA_VAZIA, HORA_APROV: '00:00:00', DATA_CANCELAMENTO: DATA_VAZIA, EXPORTADO: 'N', ORDEM_FATUR: 0,
		STATUS_RENOVACAO_CONTRATO: 'NOVO', ULTIMO_REAJUSTE: DATA_VAZIA,
		...(!textos ? { OBSERVACOES: '', OBSERVACOES2: '' } : {}),
		...(!partes ? Object.fromEntries(PARTES_CONTRATO.map((c) => [c, ''])) : {}),
		...fixos,
	};
	const fixas = Object.keys(valores).filter((c) => colunas.has(c));
	const [id] = await db_principal.query(`
		INSERT INTO ${PRI()}.cad_orca (${[...copiar, ...fixas].map((c) => `\`${c}\``).join(', ')})
		SELECT ${[...copiar.map((c) => `o.\`${c}\``), ...fixas.map((c) => `:${c}`)].join(', ')} FROM ${PRI()}.cad_orca o WHERE o.CODIGO = :origem`,
	{ replacements: { ...valores, origem }, transaction, type: QueryTypes.INSERT });
	return id;
}

/** Copia itens e serviços (e grade, composição, características e vendedores). fator: multiplica o unitário (reajuste). */
async function copiarItens(origem, novo, transaction, fator = 1) {
	for (const [tabela, fora] of ITENS) {
		const cols = [...await colunasDe(tabela)].filter((c) => !['ORCAMENTO', 'CODIGO', 'SINCRONIZADO', ...fora].includes(c));
		if (!cols.length) continue;
		await executar(`
			INSERT INTO ${PRI()}.${tabela} (\`ORCAMENTO\`, ${cols.map((c) => `\`${c}\``).join(', ')})
			SELECT :novo, ${cols.map((c) => `t.\`${c}\``).join(', ')} FROM ${PRI()}.${tabela} t WHERE t.ORCAMENTO = :origem`,
		{ novo, origem }, transaction);
	}
	if (fator !== 1) await reajuste.aplicarNosItens(novo, fator, transaction);
}

/**
 * POST /pedidos_venda/:id/contrato/adendo { itens, parcelas, partes, observacoes } — adendo do contrato (menu "Adicionar
 * Adendo" do desktop, u_consultacontrato.pas:1767): novo contrato em aberto ligado pelo CODIGO_ORCAMENTO_PAI, copiando o
 * que o usuário escolher. Não vale para um adendo (409). Exige 017.12.
 */
module.exports.adendo = async function (req, res) {
	try {
		if (!(await pode(ACOES.duplicar, req))) return semPermissao(res, 'adicionar adendos a contratos', ACOES.duplicar);
		const r = await contratoDaRota(req, res);
		if (!r) return;
		const bloqueio = await somenteConsulta(r.codigo, r.filial);
		if (bloqueio) return res.status(409).json({ message: bloqueio });
		if (numero(r.contrato_pai) > 0) return res.status(409).json({ message: `O contrato ${r.codigo} já é um adendo do contrato ${r.contrato_pai}: inclua o adendo no contrato principal.` });
		if (['CA', 'RE'].includes(r.situacao)) return res.status(409).json({ message: `O contrato ${r.codigo} está ${SITUACOES[r.situacao].toLowerCase()}: não recebe adendos.` });
		const b = req.body || {};
		const op = (k, padrao) => (b[k] === undefined ? padrao : b[k] === true || b[k] === 'S');
		const escolha = { itens: op('itens', true), parcelas: op('parcelas', false), partes: op('partes', true), observacoes: op('observacoes', false) };
		const usuario = Number(req.userId) || 0;
		const novo = await db_principal.transaction(async (transaction) => {
			const id = await copiarCabecalho(r.codigo, {
				partes: escolha.partes, textos: escolha.observacoes,
				fixos: { CODIGO_ORCAMENTO_PAI: r.codigo, LIG_ID_USUARIO: usuario, ...(escolha.itens ? {} : { TOTAL_PRODUTOS: 0, TOTAL_SERVICOS: 0, DESC_PROD: 0, DESC_SERV: 0, TOTAL_GERAL: 0 }) },
			}, transaction);
			if (escolha.itens) await copiarItens(r.codigo, id, transaction);
			if (escolha.itens && escolha.parcelas) {
				await executar(`
					INSERT INTO ${PRI()}.par_orca (ORCAMENTO, PARCELA, VALOR, VENCIMENTO, TIPO_RECEB, ORDEM_FATUR, FATURADO)
					SELECT :novo, PARCELA, VALOR, VENCIMENTO, TIPO_RECEB, 0, 'N' FROM ${PRI()}.par_orca WHERE ORCAMENTO = :origem`, { novo: id, origem: r.codigo }, transaction);
				await executar(`UPDATE ${PRI()}.cad_orca SET QTDE_PARCELAS = (SELECT COUNT(*) FROM ${PRI()}.par_orca WHERE ORCAMENTO = :novo) WHERE CODIGO = :novo`, { novo: id }, transaction);
			}
			// Vendedores (decisão 12 do Gerador sobre pedido): os itens levam a lista do contrato; sem ela, cria como no registro novo
			await vendedoresPedido.gravarVendedores(transaction, { codigo: id, vendedor: r.vendedor, cliente: r.cliente, usuario });
			return id;
		});
		const avisoComissao = await vendedoresPedido.avisoComissao(novo);
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...ROTULOS, copiado: 'Copiado' }, entidade: 'Contrato', registroId: novo, acao: 'I',
			depois: { situacao: SITUACOES.EA, origem: r.codigo, copiado: Object.entries(escolha).filter(([, v]) => v).map(([k]) => k).join(', ') },
			descricao: `ADENDO DO CONTRATO - Cód.: ${r.codigo}; ADENDO - Cód.: ${novo}`,
		});
		res.status(201).json({ message: `Adendo ${novo} incluído no contrato ${r.codigo}.${avisoComissao ? ` ${avisoComissao}` : ''}`, codigo: novo, aviso: avisoComissao });
	} catch (erro) {
		console.error('Erro ao incluir adendo:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao incluir o adendo. Nada foi gravado.' });
	}
};

/* ---------- renovação ---------- */

/**
 * POST /pedidos_venda/:id/contrato/renovar { inicio, fim, percentual, indice, gerar_titulos, plano } — continuação do
 * contrato para a nova vigência (referência: renovarAssinatura do desktop, CadOrcamentos.pas:2490, que liga a nova
 * assinatura pela ASSINATURA_ORIGEM_ID). Novo contrato em aberto com os mesmos itens (com o reajuste, se informado),
 * periodicidade, dia de vencimento e partes; parcelas geradas pela nova vigência; o anterior fica com
 * STATUS_RENOVACAO_CONTRATO = 'RENOVADO' (sai do aviso de vencimento). Com gerar_titulos e o parâmetro da empresa
 * CRIAR_PARCELA_APROVAR_CONTRATO, já gera os títulos. Exige 017.85.
 */
module.exports.renovar = async function (req, res) {
	try {
		if (!(await pode(ACOES.renovar, req))) return semPermissao(res, 'renovar contratos', ACOES.renovar);
		const r = await contratoDaRota(req, res);
		if (!r) return;
		const bloqueio = await somenteConsulta(r.codigo, r.filial);
		if (bloqueio) return res.status(409).json({ message: bloqueio });
		const [c] = await consultar(`
			SELECT DATE_FORMAT(INICIO_VIGENCIA, '%Y-%m-%d') inicio, DATE_FORMAT(FIM_VIGENCIA, '%Y-%m-%d') fim, FORMA_PAGTO_CONTRATO periodicidade,
			       IF(DIA_INTERVALO = 'D', INTERVALO_PARCELAS, 0) dia, DIA_LIMITE_PARCELAS_CONTRATO dia_limite, TOTAL_GERAL total, STATUS_RENOVACAO_CONTRATO renovacao,
			       (SELECT MAX(x.CODIGO) FROM ${PRI()}.cad_orca x WHERE x.ASSINATURA_ORIGEM_ID = :codigo AND x.TIPO = '4') renovado_para
			  FROM ${PRI()}.cad_orca WHERE CODIGO = :codigo`, { codigo: r.codigo });
		if (['CA', 'RE'].includes(r.situacao)) return res.status(409).json({ message: `O contrato ${r.codigo} está ${SITUACOES[r.situacao].toLowerCase()} e não pode ser renovado.` });
		if (c.renovado_para || c.renovacao === 'RENOVADO') return res.status(409).json({ message: `O contrato ${r.codigo} já foi renovado${c.renovado_para ? ` (contrato ${c.renovado_para})` : ''}.` });
		const b = req.body || {};
		const erros = [];
		if (!dataIso(c.inicio) || !dataIso(c.fim)) erros.push('O contrato está sem vigência: preencha a vigência antes de renovar.');
		const duracaoMeses = dataIso(c.inicio) && dataIso(c.fim) ? Math.max(Math.round(((Date.parse(c.fim) - Date.parse(c.inicio)) / 86400000 + 1) / 30.44), 1) : 12;
		const inicio = dataIso(b.inicio) || (dataIso(c.fim) ? somarDias(c.fim, 1) : null);
		const fim = dataIso(b.fim) || (inicio ? somarDias(parcelasContrato.somarMeses(inicio, duracaoMeses), -1) : null);
		if (!inicio || !fim || fim < inicio) erros.push('Informe a nova vigência (o fim não pode ser antes do início).');
		const percentual = b.percentual === undefined || b.percentual === '' ? 0 : Number(String(b.percentual).replace(',', '.'));
		if (!Number.isFinite(percentual) || percentual <= -100 || percentual > 1000) erros.push('Percentual de reajuste inválido.');
		// Dia de vencimento: o gravado; contratos antigos sem ele usam o dia do primeiro vencimento
		let dia = Number(c.dia) || 0;
		let dia2 = 0;
		const diasParcelas = await consultar(`SELECT DAY(VENCIMENTO) d FROM ${PRI()}.par_orca WHERE ORCAMENTO = :codigo ORDER BY VENCIMENTO`, { codigo: r.codigo });
		if (!dia && diasParcelas.length) dia = Number(diasParcelas[0].d);
		if (String(c.periodicidade) === 'Q') dia2 = parcelasContrato.segundoDia(diasParcelas.map((x) => x.d), dia) || 0;
		const [tipo] = await consultar(`SELECT TIPO_RECEB t FROM ${PRI()}.par_orca WHERE ORCAMENTO = :codigo AND TIPO_RECEB > 0 ORDER BY PARCELA LIMIT 1`, { codigo: r.codigo });
		if (!tipo) erros.push('O contrato não tem parcelas com tipo de recebimento para repetir na renovação.');
		const p = await parametros(r.filial);
		const fator = 1 + percentual / 100;
		const valor = arred(numero(c.total) * fator);
		const geradas = erros.length ? { parcelas: [], erros: [] } : parcelasContrato.gerar({
			inicio, fim, periodicidade: c.periodicidade || 'M', dia, dia2, diaLimite: c.dia_limite, valor, proporcional: p.proporcional, tipoRecebimento: tipo && tipo.t,
		});
		erros.push(...geradas.erros);
		if (erros.length) return erro422(res, erros);
		const gerarTitulos = (b.gerar_titulos === true || b.gerar_titulos === 'S') && p.criar_titulos_ao_aprovar;
		const plano = parseInt(helper.verificarDecodificarPk(b.plano), 10) || 0;
		const usuario = Number(req.userId) || 0;
		const quando = agora();
		const indice = String(b.indice || '').trim().slice(0, 60);

		const resultado = await db_principal.transaction(async (transaction) => {
			const atual = await registroParaAcao(r.codigo, transaction);
			const [ja] = await consultar(`SELECT CODIGO c FROM ${PRI()}.cad_orca WHERE ASSINATURA_ORIGEM_ID = :codigo AND TIPO = '4' LIMIT 1 FOR UPDATE`, { codigo: r.codigo }, transaction);
			if (ja || ['CA', 'RE'].includes(atual.situacao)) return { status: 409, message: `O contrato ${r.codigo} mudou enquanto você renovava. Atualize a tela.` };
			const novo = await copiarCabecalho(r.codigo, {
				partes: true, textos: true,
				fixos: { ASSINATURA_ORIGEM_ID: r.codigo, INICIO_VIGENCIA: inicio, FIM_VIGENCIA: fim, LIG_ID_USUARIO: usuario, DATA_FECHAMENTO_CONTRATO: DATA_VAZIA },
			}, transaction);
			await copiarItens(r.codigo, novo, transaction, fator);
			await vendedoresPedido.gravarVendedores(transaction, { codigo: novo, vendedor: r.vendedor, cliente: r.cliente, usuario });
			for (const x of geradas.parcelas) {
				await executar(`INSERT INTO ${PRI()}.par_orca (ORCAMENTO, PARCELA, VALOR, VENCIMENTO, TIPO_RECEB, ORDEM_FATUR, FATURADO) VALUES (:novo, :parcela, :valor, :vencimento, :tipo, 0, 'N')`,
					{ novo, parcela: x.parcela, valor: x.valor, vencimento: x.vencimento, tipo: x.tipo_receb }, transaction);
			}
			await executar(`UPDATE ${PRI()}.cad_orca SET QTDE_PARCELAS = :n${fator !== 1 ? ', ULTIMO_REAJUSTE = :data' : ''} WHERE CODIGO = :novo`, { n: geradas.parcelas.length, novo, data: quando.data }, transaction);
			await executar(`UPDATE ${PRI()}.cad_orca SET STATUS_RENOVACAO_CONTRATO = 'RENOVADO' WHERE CODIGO = :codigo`, { codigo: r.codigo }, transaction);
			const reaj = percentual ? ` com reajuste de ${String(percentual).replace('.', ',')}%${indice ? ` (${indice})` : ''}` : '';
			await gravarObservacao(r.codigo, usuario, `Contrato renovado pelo MaestriaTech: novo contrato ${novo}, vigência ${dataBr(inicio)} a ${dataBr(fim)}${reaj}`, quando, transaction);
			await gravarObservacao(novo, usuario, `Renovação do contrato ${r.codigo}${reaj}`, quando, transaction);
			if (fator !== 1) await reajuste.registrarHistorico({ contrato: novo, usuario, quando, percentual, indice, antes: numero(c.total), depois: valor, parcelas: geradas.parcelas.length, titulos: 0, observacao: `Renovação do contrato ${r.codigo}` }, transaction);
			let gerados = [];
			if (gerarTitulos) gerados = (await titulos.gerar(novo, { plano, usuario }, transaction)).gerados;
			return { status: 200, novo, gerados };
		});
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		// Comissão do contrato novo (com o reajuste), como no registro gravado pela tela (decisão 12 do Gerador sobre pedido)
		const avisoComissao = await vendedoresPedido.avisoComissao(resultado.novo);
		await auditoria.registrar(req, {
			...LOG, rotulos: ROTULOS, entidade: 'Contrato', registroId: r.codigo, acao: 'A',
			antes: { renovacao: 'Novo' }, depois: { renovacao: `Renovado pelo contrato ${resultado.novo}` }, descricao: `RENOVAÇÃO DE CONTRATO - Cód.: ${r.codigo}`,
		});
		await auditoria.registrar(req, {
			...LOG, rotulos: ROTULOS, entidade: 'Contrato', registroId: resultado.novo, acao: 'I',
			depois: { situacao: SITUACOES.EA, origem: r.codigo, inicio_vigencia: dataBr(inicio), fim_vigencia: dataBr(fim), valor, percentual: percentual || '', parcelas: geradas.parcelas.length, titulos: resultado.gerados.length || '' },
			descricao: `RENOVAÇÃO DO CONTRATO - Cód.: ${r.codigo}; NOVO CONTRATO - Cód.: ${resultado.novo}`,
		});
		res.status(201).json({
			message: `Contrato ${r.codigo} renovado: novo contrato ${resultado.novo} (${dataBr(inicio)} a ${dataBr(fim)}, ${geradas.parcelas.length} parcela(s)${resultado.gerados.length ? `, ${resultado.gerados.length} título(s) gerado(s)` : ''}).`,
			codigo: resultado.novo, parcelas: geradas.parcelas.length, titulos: resultado.gerados.length,
			...((b.gerar_titulos && !p.criar_titulos_ao_aprovar) || avisoComissao ? { aviso: [
				b.gerar_titulos && !p.criar_titulos_ao_aprovar ? 'Os títulos não foram gerados: a empresa não está com "Criar parcelas ao aprovar contrato". Aprove o contrato novo quando quiser gerar.' : '',
				avisoComissao,
			].filter(Boolean).join(' ') } : {}),
		});
	} catch (erro) {
		console.error('Erro ao renovar contrato:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao renovar o contrato. Nada foi gravado.' });
	}
};

/* ---------- reajuste ---------- */

/** Lê e confere o pedido de reajuste: { ids, percentual, indice, a_partir_de }. */
async function pedidoDeReajuste(req) {
	const b = req.body || {};
	const erros = [];
	const ids = [...new Set((Array.isArray(b.ids) ? b.ids : String(b.ids || '').split(',')).map((x) => Number(helper.verificarDecodificarPk(x)) || 0).filter((x) => x > 0))];
	if (!ids.length) erros.push('Escolha os contratos a reajustar.');
	if (ids.length > 200) erros.push('Reajuste até 200 contratos por vez.');
	const percentual = Number(String(b.percentual ?? '').replace(',', '.'));
	if (!Number.isFinite(percentual) || percentual === 0 || percentual <= -100 || percentual > 1000) erros.push('Informe o percentual do reajuste (diferente de zero, acima de -100%).');
	const aPartir = dataIso(b.a_partir_de) || agora().data;
	return { erros, ids, percentual, indice: String(b.indice || '').trim().slice(0, 60), aPartir };
}

/** POST /pedidos_venda/contratos/reajuste/previa — o resultado por contrato, sem gravar. */
module.exports.reajustePrevia = async function (req, res) {
	try {
		if (!(await pode(ACOES.reajustar, req))) return semPermissao(res, 'reajustar contratos', ACOES.reajustar);
		const p = await pedidoDeReajuste(req);
		if (p.erros.length) return erro422(res, p.erros);
		const contratos = [];
		for (const id of p.ids) contratos.push(await previaDe(req, id, p));
		res.json({ percentual: p.percentual, indice: p.indice, a_partir_de: p.aPartir, contratos, resumo: reajuste.resumir(contratos) });
	} catch (erro) {
		console.error('Erro na prévia do reajuste:', erro);
		res.status(500).json({ message: 'Erro ao calcular a prévia do reajuste.' });
	}
};

async function previaDe(req, id, p, transaction) {
	const r = await registroParaAcao(id, transaction);
	if (!r || !(await podeVer(req, r)) || String(r.tipo) !== '4') return { codigo: id, bloqueio: 'contrato não encontrado' };
	if (vigencia.ENCERRADAS.includes(r.situacao)) return { codigo: id, bloqueio: `está ${String(SITUACOES[r.situacao]).toLowerCase()}` };
	const so = await somenteConsulta(id, r.filial);
	if (so) return { codigo: id, bloqueio: 'só consulta no MaestriaTech (pedagógico ou condições por item)' };
	return { codigo: id, vendedor: r.vendedor, cliente: r.cliente, ...(await reajuste.calcular(id, { fator: 1 + p.percentual / 100, aPartir: p.aPartir }, transaction)) };
}

/**
 * POST /pedidos_venda/contratos/reajuste — reajusta itens (valor do contrato), parcelas a vencer a partir da data e os
 * títulos em aberto ligados a elas; títulos pagos, parciais, em remessa ou agrupados não mudam. Tudo ou nada: contrato
 * bloqueado na hora de gravar = 409 e nenhum é reajustado. Grava ULTIMO_REAJUSTE, o histórico (contrato_reajuste),
 * a observação no contrato e a auditoria. Com a comissão sobre o pedido, recalcula a comissão de cada contrato depois
 * (falha vira aviso). Exige 017.84.
 */
module.exports.reajustar = async function (req, res) {
	try {
		if (!(await pode(ACOES.reajustar, req))) return semPermissao(res, 'reajustar contratos', ACOES.reajustar);
		const p = await pedidoDeReajuste(req);
		if (p.erros.length) return erro422(res, p.erros);
		const fator = 1 + p.percentual / 100;
		const usuario = Number(req.userId) || 0;
		const quando = agora();
		const resultado = await db_principal.transaction(async (transaction) => {
			const previas = [];
			for (const id of p.ids) previas.push(await previaDe(req, id, p, transaction));
			const bloqueados = previas.filter((x) => x.bloqueio);
			if (bloqueados.length) return { status: 409, bloqueados };
			for (const x of previas) {
				await reajuste.gravar(x, { fator, aPartir: p.aPartir, data: quando.data }, transaction);
				await vendedoresPedido.gravarVendedores(transaction, { codigo: x.codigo, vendedor: x.vendedor, cliente: x.cliente, usuario });
				const texto = `Reajuste de ${String(p.percentual).replace('.', ',')}%${p.indice ? ` (${p.indice})` : ''}: valor ${x.valor_antes.toFixed(2)} -> ${x.valor_depois.toFixed(2)}; ${x.parcelas.length} parcela(s) e ${x.titulos.length} título(s) a partir de ${dataBr(p.aPartir)}`;
				await gravarObservacao(x.codigo, usuario, texto, quando, transaction);
				await reajuste.registrarHistorico({
					contrato: x.codigo, usuario, quando, percentual: p.percentual, indice: p.indice, antes: x.valor_antes, depois: x.valor_depois,
					parcelas: x.parcelas.length, titulos: x.titulos.length, observacao: `A partir de ${dataBr(p.aPartir)}`,
				}, transaction);
			}
			return { status: 200, previas };
		});
		if (resultado.status === 409) {
			return res.status(409).json({ message: 'Nenhum contrato foi reajustado.', bloqueados: resultado.bloqueados.map((x) => ({ codigo: x.codigo, motivo: x.bloqueio })) });
		}
		// Comissão com o valor novo, como no registro gravado pela tela (decisão 12 do Gerador sobre pedido)
		const semComissao = [];
		for (const x of resultado.previas) if (await vendedoresPedido.avisoComissao(x.codigo)) semComissao.push(x.codigo);
		for (const x of resultado.previas) {
			await auditoria.registrar(req, {
				...LOG, rotulos: ROTULOS, entidade: 'Contrato', registroId: x.codigo, acao: 'A',
				antes: { valor: x.valor_antes, parcelas: x.parcelas.map((y) => `${y.parcela}: ${y.antes.toFixed(2)}`).join('; ') },
				depois: { valor: x.valor_depois, parcelas: x.parcelas.map((y) => `${y.parcela}: ${y.depois.toFixed(2)}`).join('; '), percentual: `${p.percentual}%`, indice: p.indice },
				descricao: `REAJUSTE DE CONTRATO - Cód.: ${x.codigo}`,
			});
		}
		const aviso = semComissao.length ? `A comissão não foi recalculada no(s) contrato(s) ${semComissao.join(', ')}: recalcule pelo Gerador de comissões (modo Pedidos).` : '';
		res.json({
			message: `${resultado.previas.length} contrato(s) reajustado(s) em ${String(p.percentual).replace('.', ',')}%.${aviso ? ` ${aviso}` : ''}`,
			contratos: resultado.previas.map((x) => x.codigo), ...(aviso ? { aviso } : {}),
		});
	} catch (erro) {
		console.error('Erro ao reajustar contratos:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao reajustar. Nada foi gravado.' });
	}
};

/* ---------- impressão ---------- */

/** GET /pedidos_venda/:id/contrato/impressao — tudo o que o PDF do contrato mostra. 017.08 (em aberto) / 019.07 (finalizado). */
module.exports.impressao = async function (req, res) {
	try {
		const r = await contratoDaRota(req, res);
		if (!r) return;
		const perm = contratoFinalizado(r) ? ACOES.relatorios_finalizados : ACOES.relatorios;
		if (!(await pode(perm, req))) return semPermissao(res, 'imprimir contratos', perm);
		res.json(await dadosImpressao(r.codigo));
	} catch (erro) {
		console.error('Erro ao montar a impressão do contrato:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao montar o contrato para impressão.' });
	}
};

async function dadosImpressao(codigo) {
	const [c] = await consultar(`
		SELECT c.CODIGO codigo, c.SITUACAO situacao, c.FILIAL filial, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro, c.TOTAL_GERAL total,
		       TRIM(e.RAZAO_SOCIAL) empresa_razao, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa_nome, TRIM(e.CNPJ) empresa_cnpj,
		       TRIM(e.ENDERECO) empresa_endereco, TRIM(e.NUMERO) empresa_numero, TRIM(e.BAIRRO) empresa_bairro, TRIM(e.CIDADE) empresa_cidade, TRIM(e.ESTADO) empresa_uf,
		       TRIM(cl.NOME) cliente_nome, TRIM(cl.CPF) cliente_documento, TRIM(cl.RG) cliente_rg, TRIM(cl.ENDERECO) cliente_endereco, TRIM(cl.NUMERO) cliente_numero,
		       TRIM(cl.BAIRRO) cliente_bairro, TRIM(cl.CIDADE) cliente_cidade, TRIM(cl.ESTADO) cliente_uf, TRIM(cl.CEP) cliente_cep, TRIM(cl.EMAIL) cliente_email,
		       TRIM(cl.CELULAR) cliente_celular, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) vendedor,
		       CONVERT(c.OBSERVACOES USING utf8) observacoes
		  FROM ${PRI()}.cad_orca c
		  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
		  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
		  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.VENDEDOR
		 WHERE c.CODIGO = :codigo`, { codigo });
	const contrato = await dadosDoContrato(codigo, c);
	const [itens, servicos] = await Promise.all([
		consultar(`SELECT p.PRODUTO codigo, TRIM(d.DESCRICAO) descricao, TRIM(p.UNIDADE) unidade, p.QUANTIDADE quantidade, p.UNITARIO unitario, p.QUANTIDADE * p.UNITARIO - p.DESCONTO total
			FROM ${PRI()}.pro_orca p LEFT JOIN ${PUB()}.cad_prod d ON d.CODIGO = p.PRODUTO WHERE p.ORCAMENTO = :codigo ORDER BY p.SEQUENCIA`, { codigo }),
		consultar(`SELECT s.SERVICO codigo, TRIM(d.APLICACAO) descricao, s.QUANTIDADE quantidade, s.UNITARIO unitario, s.QUANTIDADE * s.UNITARIO - s.DESCONTO total
			FROM ${PRI()}.ser_orca s LEFT JOIN ${PUB()}.cad_serv d ON d.CODIGO = s.SERVICO WHERE s.ORCAMENTO = :codigo ORDER BY s.SEQUENCIA`, { codigo }),
	]);
	const tipos = await consultar(`SELECT CODIGO c, TRIM(NOME) n FROM ${FIN()}.tip_rece`).catch(() => []);
	const nomeTipo = new Map(tipos.map((t) => [Number(t.c), t.n]));
	const { parametros: _p, assinatura: _a, ...dados } = contrato;
	return {
		...c, total: numero(c.total), situacao_nome: SITUACOES[c.situacao] || c.situacao, observacoes: String(c.observacoes || '').replace(/\0/g, '').trim(),
		contrato: { ...dados, periodicidade_nome: parcelasContrato.NOMES_PERIODO[dados.periodicidade] || '' },
		itens: [...itens, ...servicos].map((i) => ({ ...i, quantidade: numero(i.quantidade), unitario: arred(i.unitario, 4), total: arred(i.total) })),
		parcelas: dados.titulos.map((t) => ({ ...t, tipo_recebimento: nomeTipo.get(t.tipo_receb) || '' })),
	};
}

/* ---------- exclusão ---------- */

// Partes apagadas junto com o contrato
const PARTES_EXCLUSAO = ['pro_orca', 'ser_orca', 'par_orca', 'obs_orc', 'grad_orca', 'hist_orc', 'vend_orca', 'comp_orca', 'carac_orca'];

/**
 * Exclusão de contratos (chamada pelo DELETE /pedidos_venda/:ids). Tudo ou nada numa transação: 409 se algum tiver
 * título pago/parcial, título em remessa/com boleto registrado/agrupado, situação AI/AP/FP/FI/BM, adendos, renovação ou nota (faturado);
 * o caminho é cancelar. Os títulos em aberto do contrato são apagados junto. Excluir uma renovação devolve o
 * contrato anterior para "Novo" (pode ser renovado de novo).
 */
async function excluir(req, res, codigos, motivo) {
	const bloqueados = [];
	const registros = [];
	for (const codigo of codigos) {
		const r = await registroParaAcao(codigo);
		if (!r || !(await podeVer(req, r))) { bloqueados.push({ codigo, motivo: 'não encontrado' }); continue; }
		const so = await somenteConsulta(codigo, r.filial);
		if (so) { bloqueados.push({ codigo, motivo: 'só consulta no MaestriaTech (pedagógico ou condições por item)' }); continue; }
		if (['AI', 'AP', 'FP', 'FI', 'BM'].includes(r.situacao)) { bloqueados.push({ codigo, motivo: `${String(SITUACOES[r.situacao]).toLowerCase()} — use Cancelar contrato` }); continue; }
		if (numero(r.faturado) > 0) { bloqueados.push({ codigo, motivo: 'tem itens ou parcelas faturados (nota)' }); continue; }
		const [v] = await consultar(`SELECT (SELECT COUNT(*) FROM ${PRI()}.cad_orca a WHERE a.CODIGO_ORCAMENTO_PAI = :c) adendos,
			(SELECT COUNT(*) FROM ${PRI()}.cad_orca n WHERE n.ASSINATURA_ORIGEM_ID = :c) renovacoes`, { c: codigo });
		if (Number(v.adendos)) { bloqueados.push({ codigo, motivo: `tem ${v.adendos} adendo(s) — exclua ou cancele os adendos antes` }); continue; }
		if (Number(v.renovacoes)) { bloqueados.push({ codigo, motivo: 'já foi renovado — o contrato da renovação depende dele' }); continue; }
		const t = await titulos.abertos(codigo);
		if (t.baixados.length) { bloqueados.push({ codigo, motivo: `tem ${t.baixados.length} título(s) pago(s) ou parcial(is) — use Cancelar contrato` }); continue; }
		if (t.impedem.length) { bloqueados.push({ codigo, motivo: titulos.textoImpedem(t.impedem).replace(/<br>• /g, '; ') }); continue; }
		registros.push({ ...r, titulos: t.emAberto });
	}
	if (bloqueados.length) return res.status(409).json({ message: codigos.length > 1 ? 'Nenhum contrato foi excluído.' : 'O contrato não foi excluído.', bloqueados });
	try {
		await db_principal.transaction(async (transaction) => {
			for (const r of registros) {
				const t = await titulos.abertos(r.codigo, transaction);
				if (t.baixados.length || t.impedem.length) throw Object.assign(new Error('mudou'), { conflito: r.codigo });
				await titulos.excluirAbertos(t.emAberto.map((x) => Number(x.codigo)), transaction);
			}
			const lista = registros.map((r) => r.codigo);
			for (const tabela of PARTES_EXCLUSAO) await executar(`DELETE FROM ${PRI()}.${tabela} WHERE ORCAMENTO IN (:lista)`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI()}.motivo_can_contrato WHERE LIG_ID_CONTRATO IN (:lista)`, { lista }, transaction);
			for (const tabela of ['contrato_reajuste', 'contrato_assinatura']) {
				if (await vigencia.existeTabela(tabela)) await executar(`DELETE FROM ${PRI()}.${tabela} WHERE CONTRATO_ID IN (:lista)`, { lista }, transaction);
			}
			// Contrato anterior de uma renovação excluída volta a "Novo"
			await executar(`UPDATE ${PRI()}.cad_orca o JOIN ${PRI()}.cad_orca n ON n.ASSINATURA_ORIGEM_ID = o.CODIGO
				SET o.STATUS_RENOVACAO_CONTRATO = 'NOVO' WHERE n.CODIGO IN (:lista) AND n.TIPO = '4'`, { lista }, transaction);
			await executar(`DELETE FROM ${PRI()}.cad_orca WHERE CODIGO IN (:lista)`, { lista }, transaction);
		});
	} catch (erro) {
		if (erro.conflito) return res.status(409).json({ message: 'Nenhum contrato foi excluído.', bloqueados: [{ codigo: erro.conflito, motivo: 'um título mudou enquanto você excluía; atualize a tela' }] });
		if (erro && erro.parent && erro.parent.errno === 1451) {
			const tabela = (String(erro.parent.sqlMessage || '').match(/`[^`]+`\.`([^`]+)`, CONSTRAINT/) || [])[1] || 'outro cadastro';
			return res.status(409).json({ message: 'Nenhum contrato foi excluído.', bloqueados: [{ codigo: codigos.join(', '), motivo: `está ligado a ${tabela} no MaestriaTech desktop` }] });
		}
		throw erro;
	}
	for (const r of registros) {
		await auditoria.registrar(req, {
			...LOG, rotulos: ROTULOS, entidade: 'Contrato', registroId: r.codigo, acao: 'E',
			antes: { situacao: SITUACOES[r.situacao], titulos_excluidos: r.titulos.map((x) => x.documento).join(', ') },
			descricao: `nº ${r.codigo}${motivo ? ` - Motivo da exclusão : ${motivo}` : ''}`,
		});
	}
	return res.json({ message: codigos.length > 1 ? `${codigos.length} contratos excluídos.` : `Contrato ${codigos[0]} excluído.` });
}

module.exports.dadosDoContrato = dadosDoContrato;
module.exports.blocoResumo = blocoResumo;
module.exports.dadosImpressao = dadosImpressao;
module.exports.somenteConsulta = somenteConsulta;
module.exports.marcarSomenteConsulta = marcarSomenteConsulta;
module.exports.parametros = parametros;
module.exports.contratoDaRota = contratoDaRota;
module.exports.excluir = excluir;
module.exports.ACOES = ACOES;
