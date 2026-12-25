const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const ordens = require('./ordem_repasse');
const faturamento = require('./ordem_repasse_faturamento');
const prenota = require('./ordem_repasse_prenota');
const transacaoVenda = require('../fiscal/tributacao/transacao_venda');
const regraIbsCbs = require('../geral/regra_ibscbs/consulta');
const { D } = require('./decimal');
const travaFiscal = require('../contabil/fechamento_fiscal/trava_documentos');

/*
 * Imobiliária > Ordens de Faturamento > Repasse: ações do menu da consulta do SAX desktop (IMOBILIARIA/forms_consulta/
 * u_consultaOrdensContratoAdm.pas e data_module/u_dm_ordensRepasse.pas), sem HTTP:
 *   - opções do faturamento (tela "Dados adicionais para o faturamento da Taxa Administrativa", _Shared/forms_filtro/u_filtroDadosNotaFiscal.pas);
 *   - estorno da ordem inteira (popEstornarOrdemClick → Estornar) e estorno por proprietário (popEstornoIndividual* → EstornarIndividual);
 *   - recalcular pré-nota (popRECALCULARPRENOTAClick), recalcular o total (popRecalcularTotalOrdemClick), corrigir a ligação
 *     título x pré-nota (popCorrigirligaodestaOrdem1Click), alterar o IBS/CBS das pré-notas (popAlterarIBSCBSPreNotasClick) e gerar
 *     as NFS-e (popGerarNFSedestaOrdemClick → GerarNFSe_Imobiliaria). A NFS-e é só gravada (cad_nf, mvto_servicos, mvto_tributos,
 *     mvto_servico_ibscbs, vend_nf), como no desktop: a transmissão à prefeitura é feita depois no gerenciador de faturamentos.
 * O faturamento (prévia e definitivo) está em ordem_repasse_faturamento.js e a pré-nota em ordem_repasse_prenota.js.
 *
 * Cada ação roda numa transação só (principal, financeiro e público ficam no mesmo servidor) com a ordem travada (SELECT ... FOR
 * UPDATE); a numeração da série da NFS-e também é travada. O log do desktop (tabela log) volta em `logs` para quem chama gravar depois
 * do commit; `antes`/`depois` resumem a ordem para a auditoria. Ordem inexistente ou de empresa não liberada: 404.
 *
 * Diferenças em relação ao desktop (defeitos corrigidos; ver o relatório da entrega):
 *   - estorno total: NFS-e transmitida e aguardando a prefeitura (T/P) também bloqueia, além da autorizada (A); título a receber do
 *     saldo negativo agrupado no financeiro também bloqueia; o IBS/CBS das notas apagadas (mvto_servico_ibscbs) é apagado junto;
 *     a data do faturamento fica vazia (NULL);
 *   - estorno por proprietário: confere e desfaz TODOS os títulos do proprietário na ordem (o desktop olhava só o primeiro e deixava
 *     os demais, como o título de extras "Rep..."), apaga TODAS as notas das pré-notas dele, bloqueia título agrupado e NFS-e
 *     transmitida, apaga todo o movimento dele na ordem (o desktop deixava o de outra pré-nota), libera só as ligações título x
 *     movimento dele (o desktop liberava a do coproprietário no mesmo título) e todos os extras dele na ordem; a ordem que fica sem
 *     movimento é excluída como no desktop, mas os itens que ainda apontavam para ela são liberados;
 *   - recalcular pré-nota: as ligações com o título (contrato_adm_ct_pagar.LIG_ID_PRENOTA) passam para a pré-nota nova (o desktop
 *     deixava o ID antigo, o que obrigava o "Corrigir ligação"); juros e multa pelos parâmetros da imobiliária da filial;
 *   - corrigir ligação: só troca a pré-nota da ligação do título do proprietário que aponta para uma pré-nota que não existe mais
 *     (o desktop pegava a primeira ligação do fornecedor, inclusive a do título de extras, e trocava também o movimento e o título
 *     gerador);
 *   - NFS-e: o número é travado e não se repete (o desktop lia ULT_NF + 1 sem trava e, na série de número manual, repetia o número);
 *     retenção de PIS/COFINS da própria pré-nota (o desktop relia a regra de COFINS atual); proprietário sem cliente vira aviso (o
 *     desktop pulava em silêncio); o log conta só as notas geradas.
 */

const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;

const consultar = (t, sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
async function executar(t, sql, replacements = {}) {
	const [r] = await principal.query(sql, { replacements, transaction: t });
	return Number(r && r.affectedRows !== undefined ? r.affectedRows : 0);
}
async function inserir(t, sql, replacements = {}) {
	const [id] = await principal.query(sql, { replacements, type: QueryTypes.INSERT, transaction: t });
	return Number(id) || 0;
}

const { ErroOrdem } = ordens;
/** Usa a transação de quem chama (`opc.transaction`, sem commit; testes) ou abre uma nova. */
const emTransacao = (opc, fn) => (opc && opc.transaction ? fn(opc.transaction) : principal.transaction(fn));
const num = (v) => Number(v) || 0;
const int = (v) => Math.trunc(Number(v) || 0);
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const centavos = (v) => Math.round(Number(((Number(v) || 0) * 100).toFixed(6))) / 100;
const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hojeLocal = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const horaLocal = () => new Date().toLocaleTimeString('sv-SE', { timeZone: 'America/Sao_Paulo', hour12: false });
const listaInt = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(int).filter((x) => x > 0))];
const invalido = (erros, extra = {}) => new ErroOrdem('invalido', erros.join(' '), { erros, ...extra });
const emUso = (mensagem, extra = {}) => new ErroOrdem('em_uso', mensagem, extra);
const DATA = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;

/** Situações da NFS-e (cad_nf.SITUACAO_NFSE) que impedem apagar a nota: autorizada, transmitida e pendente na prefeitura. */
const NFSE_TRANSMITIDA = ['A', 'T', 'P'];
const NOMES_NFSE = { N: 'não transmitida', T: 'transmitida (aguardando a prefeitura)', R: 'rejeitada', P: 'pendente na prefeitura', A: 'autorizada', D: 'denegada', C: 'cancelada' };
const TIPOS_NOTA = ['CONSIDERAR_ALUGUEL_GARANTIDO', 'CONSIDERAR_TITULOS', 'DECIMO_TERCEIRO', 'DECIMO_TODOS', 'REPASSAR_LUVAS', 'REPASSAR_CANCELADOS',
	'REPASSAR_EXTRAS', 'REPASSAR_FATURLOJA'];

// ------------------------------------------------------------------ ordem, estado e notas

/** Trava a ordem (FOR UPDATE) e devolve o cabeçalho; 404 se não existe ou é de empresa não liberada. */
async function travar(t, codigo, filtroFilial = '') {
	const [o] = await consultar(t, `Select O.ID_ORDEM, O.LIG_ID_FILIAL, COALESCE(O.SITUACAO, 'A') AS SITUACAO, TRIM(O.DESCRICAO) AS DESCRICAO,
			${TIPOS_NOTA.map((k) => `O.${k}`).join(', ')}, O.CONSIDERAR_EXTRAS, COALESCE(O.LIG_ID_PLANO_FINANCEIRO, 0) AS LIG_ID_PLANO_FINANCEIRO,
			COALESCE(O.TOTAL_VALOR, 0) AS TOTAL_VALOR, ${DATA('O.DATA_REFER_FATUR')} AS DATA_REFER_FATUR
		From ordens_contrato_adm O Where O.ID_ORDEM = :codigo ${filtroFilial} FOR UPDATE`, { codigo });
	if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${codigo} não encontrada.`);
	o.SITUACAO = txt(o.SITUACAO) || 'A';
	o.DESCRICAO = txt(o.DESCRICAO);
	return o;
}

const exigirFaturada = (o) => {
	if (o.SITUACAO !== 'F') throw emUso('Esta Ordem não foi faturada definitivamente!');
};

/** Resumo da ordem para a auditoria (antes/depois) e a resposta. */
async function estado(t, codigo) {
	const [o] = await consultar(t, `Select COALESCE(SITUACAO, 'A') AS situacao, COALESCE(TOTAL_VALOR, 0) AS total, ${DATA('DATA_FATURAMENTO')} AS data_faturamento
		From ordens_contrato_adm Where ID_ORDEM = :codigo`, { codigo });
	if (!o) return { situacao: 'Excluída', total_valor: '', data_faturamento: '', lancamentos: '', prenotas: '', notas: '', titulos_pagar: '', titulos_receber: '' };
	const [[m], [p], [tp], [tr]] = await Promise.all([
		consultar(t, 'Select COUNT(*) AS n, COALESCE(SUM(DEFINITIVO = \'S\'), 0) AS d From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :codigo', { codigo }),
		consultar(t, 'Select COUNT(*) AS n, COALESCE(SUM(LIG_CODIGO_NF > 0), 0) AS nf From prenota_servico Where LIG_ID_ORDEM_ADM = :codigo', { codigo }),
		consultar(t, `Select COUNT(*) AS n, COALESCE(SUM(P.VALOR), 0) AS v From ${FIN()}.ct_pagar P
			Where P.CODIGO IN (Select L.LIG_CODIGO_CT_PAGAR From contrato_adm_ct_pagar L Where L.LIG_ID_ORDEM_ADM = :codigo And L.LIG_CODIGO_CT_PAGAR > 0)`, { codigo }),
		consultar(t, `Select COUNT(*) AS n, COALESCE(SUM(R.VALOR), 0) AS v From ${FIN()}.ct_receb R
			Where R.CODIGO IN (Select L.LIG_CODIGO_CT_RECEB_GERADOR From contrato_adm_ct_pagar L Where L.LIG_ID_ORDEM_ADM = :codigo
				And COALESCE(L.LIG_CODIGO_CT_PAGAR, 0) = 0 And L.LIG_CODIGO_CT_RECEB_GERADOR > 0)`, { codigo }),
	]);
	const qv = (x) => (int(x.n) ? `${int(x.n)} (${fmt(x.v)})` : '');
	return {
		situacao: { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' }[txt(o.situacao)] || txt(o.situacao),
		total_valor: fmt(o.total), data_faturamento: ordens.br(o.data_faturamento),
		lancamentos: int(m.n) ? `${int(m.n)}${int(m.d) ? ` (${int(m.d)} definitivo(s))` : ''}` : '',
		prenotas: int(p.n) ? String(int(p.n)) : '', notas: int(p.nf) ? String(int(p.nf)) : '',
		titulos_pagar: qv(tp), titulos_receber: qv(tr),
	};
}
/** Situação da ordem (A, P, F, C) ou '' se ela foi excluída. */
async function situacaoAtual(t, codigo) {
	const [o] = await consultar(t, "Select COALESCE(SITUACAO, 'A') AS s From ordens_contrato_adm Where ID_ORDEM = :codigo", { codigo });
	return o ? txt(o.s) || 'A' : '';
}
const ROTULOS_ESTADO = {
	situacao: 'Situação', total_valor: 'Total da ordem', data_faturamento: 'Data do faturamento', lancamentos: 'Lançamentos do repasse',
	prenotas: 'Pré-notas', notas: 'NFS-e geradas', titulos_pagar: 'Títulos a pagar', titulos_receber: 'Títulos a receber (saldo negativo)',
};

const existeTabelas = new Map();
async function existeTabela(t, tabela) {
	const chave = `${bancoEmpresa.prefixo()}.${tabela}`;
	if (!existeTabelas.has(chave)) existeTabelas.set(chave, (await consultar(t, `show tables like '${tabela}'`)).length > 0);
	return existeTabelas.get(chave);
}

/** Apaga as notas (cad_nf) e o que o GerarNFSe_Imobiliaria gravou com elas; o IBS/CBS do item também (o desktop o deixava). */
async function apagarNotas(t, notas) {
	const lista = listaInt(notas);
	if (!lista.length) return 0;
	await travaFiscal.exigirNotas(lista, 'excluir as notas da ordem', (m) => emUso(m), t);
	if (await existeTabela(t, 'mvto_servico_ibscbs')) {
		await executar(t, 'Delete From mvto_servico_ibscbs Where MOVIMENTO_SERVICO_ID IN (Select CODIGO From mvto_servicos Where CHAVE_MVTO IN (:lista))', { lista });
	}
	await executar(t, 'Delete From vend_nf Where COD_NF IN (:lista)', { lista });
	await executar(t, 'Delete From mvto_servicos Where CHAVE_MVTO IN (:lista)', { lista });
	await executar(t, 'Delete From mvto_tributos Where CHAVE_MVTO IN (:lista)', { lista });
	return executar(t, 'Delete From cad_nf Where CODIGO IN (:lista)', { lista });
}

/** Notas das pré-notas (da ordem ou de um proprietário) com a situação na prefeitura. */
const notasDasPrenotas = (t, ordem, proprietario = 0) => consultar(t, `Select P.ID AS prenota, P.LIG_ID_PROPRIETARIO AS proprietario, P.LIG_CODIGO_NF AS nota,
		N.CODIGO AS existe, COALESCE(N.SITUACAO_NFSE, '') AS situacao, N.NUMERO_NF AS numero, COALESCE(N.NUMERO_NFSE, 0) AS numero_nfse
	From prenota_servico P Left Join cad_nf N On N.CODIGO = P.LIG_CODIGO_NF
	Where P.LIG_ID_ORDEM_ADM = :ordem ${proprietario ? 'And P.LIG_ID_PROPRIETARIO = :proprietario' : ''} And P.LIG_CODIGO_NF > 0`, { ordem, proprietario });

const descreverNota = (n) => `NF ${int(n.numero) || int(n.nota)}${int(n.numero_nfse) ? ` (NFS-e ${int(n.numero_nfse)})` : ''}: ${NOMES_NFSE[n.situacao] || n.situacao}`;

// ------------------------------------------------------------------ faturamento: opções da tela de dados da nota

/** Séries da transação (SERIE1..5) válidas para nota da empresa, com o próximo número (cmbSerieChange do desktop). */
async function seriesDaTransacao(t, filial, tr) {
	const codigos = ['SERIE1', 'SERIE2', 'SERIE3', 'SERIE4', 'SERIE5'].map((k) => int(tr[k])).filter((c) => c > 0);
	if (!codigos.length) return [];
	const linhas = await consultar(t, `Select S.CODIGO, TRIM(S.NOME) AS NOME, COALESCE(S.NUM_AUTO, '0') AS NUM_AUTO, COALESCE(S.ULT_NF, 0) AS ULT_NF, N.CODIGO AS NOTA
		From series S Left Join cad_nf N On N.SERIE = S.CODIGO And N.NUMERO_NF = S.ULT_NF
		Where S.FILIAL = :filial And (S.TIPO_IMPR In ('N', 'PE', 'CF', 'DN', 'DS', 'DC', 'DT') Or S.TIPO_IMPR Is Null) And S.CODIGO IN (:codigos)
		Group by S.CODIGO`, { filial, codigos });
	const porCodigo = new Map(linhas.map((s) => [int(s.CODIGO), s]));
	return codigos.filter((c, i) => porCodigo.has(c) && codigos.indexOf(c) === i).map((c) => {
		const s = porCodigo.get(c);
		const numAuto = txt(s.NUM_AUTO) || '0';
		return {
			codigo: c, nome: txt(s.NOME), num_auto: numAuto, ultimo_numero: int(s.ULT_NF),
			proximo_numero: numAuto === '3' ? 0 : int(s.ULT_NF) + 1,
			numero_editavel: numAuto === '2' || numAuto === '3',
			// Série nova (ULT_NF 0) não tem nota anterior a procurar: sem aviso
			ultimo_na_base: !(numAuto === '0' && int(s.ULT_NF) > 0 && !int(s.NOTA)),
		};
	});
}

/** Transações de venda (saída) ativas da empresa, liberadas ao usuário (transacoes_vendedor), com as séries. */
async function transacoesDaEmpresa(t, req, filial) {
	const liberadas = await transacaoVenda.liberadasAoVendedor(req, filial, { transaction: t });
	if (liberadas && !liberadas.length) return [];
	const linhas = await consultar(t, `Select CODIGO, TRIM(NOME) AS NOME, COALESCE(CENTRO_CUSTO, 0) AS CENTRO_CUSTO, SERIE1, SERIE2, SERIE3, SERIE4, SERIE5
		From transacoes Where ENT_SAI = 'S' And FILIAL = :filial And TIPO = 'V' And ATIVA <> 'N' ${liberadas ? 'And CODIGO IN (:liberadas)' : ''}
		Order by NOME`, { filial, liberadas });
	const lista = [];
	for (const tr of linhas) {
		lista.push({ codigo: int(tr.CODIGO), nome: txt(tr.NOME), plano_financeiro: int(tr.CENTRO_CUSTO), series: await seriesDaTransacao(t, filial, tr) });
	}
	return lista;
}

const nomePlano = async (t, codigo) => {
	if (!codigo) return '';
	const [p] = await consultar(t, 'Select TRIM(NOME) AS NOME From plano_financeiro Where CODIGO = :codigo', { codigo });
	return p ? txt(p.NOME) : '';
};

/**
 * GET /ordem_repasse/:id/faturar/opcoes: o que a tela de dados da nota do desktop mostra antes do faturamento (empresa, transações de
 * venda da empresa com as séries e o próximo número, plano financeiro), com os valores iniciais (os da primeira pré-nota da ordem,
 * senão a primeira transação e a primeira série dela; plano da transação ou o da ordem) e as ordens já faturadas hoje.
 *   empresas: empresas liberadas ao usuário ([{ filial, nome }]); q.filial_nf: outra empresa para a nota.
 */
async function opcoesFaturar(req, id, filtroFilial, empresas, q = {}, opc = {}) {
	const codigo = ordens.codigoReal(id);
	return emTransacao(opc, async (t) => {
		const [o] = await consultar(t, `Select O.ID_ORDEM, O.LIG_ID_FILIAL, COALESCE(O.SITUACAO, 'A') AS SITUACAO, TRIM(O.DESCRICAO) AS DESCRICAO,
				${TIPOS_NOTA.map((k) => `O.${k}`).join(', ')}, COALESCE(O.LIG_ID_PLANO_FINANCEIRO, 0) AS LIG_ID_PLANO_FINANCEIRO
			From ordens_contrato_adm O Where O.ID_ORDEM = :codigo ${filtroFilial}`, { codigo });
		if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${id} não encontrada.`);
		const precisaNota = TIPOS_NOTA.some((k) => txt(o[k]) === 'S');
		const [pn] = await consultar(t, 'Select LIG_ID_FILIAL, TRANSACAO, SERIE, LIG_ID_PLANOFINANCEIRO From prenota_servico Where LIG_ID_ORDEM_ADM = :codigo Order by ID Limit 1', { codigo });
		const filialPadrao = (pn && int(pn.LIG_ID_FILIAL)) || int(o.LIG_ID_FILIAL);
		const filial = int(q.filial_nf) || filialPadrao;
		const transacoes = await transacoesDaEmpresa(t, req, filial);
		const avisos = [];
		let tr = transacoes.find((x) => pn && x.codigo === int(pn.TRANSACAO) && filial === filialPadrao) || transacoes[0] || null;
		if (int(q.transacao)) tr = transacoes.find((x) => x.codigo === int(q.transacao)) || tr;
		const serie = tr ? (tr.series.find((s) => s.codigo === int(q.serie)) || tr.series.find((s) => pn && s.codigo === int(pn.SERIE)) || tr.series[0] || null) : null;
		const plano = (tr && tr.plano_financeiro) || (pn && filial === filialPadrao && int(pn.LIG_ID_PLANOFINANCEIRO)) || int(o.LIG_ID_PLANO_FINANCEIRO);
		if (precisaNota && !transacoes.length) avisos.push(`A empresa ${filial} não tem transação de venda (saída) ativa liberada para você: cadastre ou libere uma antes do faturamento.`);
		if (serie && !serie.ultimo_na_base) avisos.push(`O último faturamento informado na série ${serie.nome} não está na base de dados.`);
		const hoje = hojeLocal();
		const faturadasHoje = (await consultar(t, 'Select ID_ORDEM From ordens_contrato_adm Where SITUACAO = \'F\' And DATA_FATURAMENTO = :hoje And ID_ORDEM <> :codigo',
			{ hoje, codigo })).map((x) => int(x.ID_ORDEM));
		// Planos: o da ordem, o das transações e o escolhido (a lista completa tem milhares: a busca de planos do front completa)
		const codigosPlano = [...new Set([plano, int(o.LIG_ID_PLANO_FINANCEIRO), ...transacoes.map((x) => x.plano_financeiro)].filter((x) => x > 0))];
		const planos = codigosPlano.length
			? (await consultar(t, 'Select CODIGO, TRIM(NOME) AS NOME From plano_financeiro Where CODIGO IN (:codigosPlano) Order by NOME', { codigosPlano }))
				.map((p) => ({ id: int(p.CODIGO), nome: `${int(p.CODIGO)} - ${txt(p.NOME)}` }))
			: [];
		const padrao = {
			filial_nf: filial, transacao: tr ? tr.codigo : 0, serie: serie ? serie.codigo : 0, plano_financeiro: plano, plano_nome: await nomePlano(t, plano),
			numero_nf: serie ? serie.proximo_numero : 0,
		};
		return {
			...padrao,
			exige_nota: precisaNota,
			numero_editavel: !!(serie && serie.numero_editavel),
			filiais: empresas.map((e) => ({ id: int(e.filial), nome: `${int(e.filial)} - ${txt(e.nome)}` })),
			transacoes: transacoes.map((x) => ({
				id: x.codigo, nome: `${x.codigo} - ${x.nome}`, filial, plano_financeiro: x.plano_financeiro,
				series: x.series.map((sr) => ({ id: sr.codigo, nome: sr.nome, ...sr })),
			})),
			series: tr ? tr.series.map((sr) => ({ id: sr.codigo, nome: sr.nome, ...sr })) : [],
			planos,
			ordem: { codigo: id, numero: codigo, descricao: txt(o.DESCRICAO), situacao: txt(o.SITUACAO) || 'A', filial: int(o.LIG_ID_FILIAL) },
			situacao: txt(o.SITUACAO) || 'A',
			precisa_nota: precisaNota,
			ordens_faturadas_hoje: faturadasHoje,
			padrao,
			avisos,
		};
	});
}

/** Confere se a transação da nota está liberada ao usuário (o faturamento confere o resto). Devolve a lista de problemas. */
async function conferirTransacaoDoUsuario(req, corpo, filialOrdem) {
	const transacao = int(corpo.transacao || corpo.transacao_nf);
	if (!transacao) return [];
	const filial = int(corpo.filial_nf) || filialOrdem;
	const liberadas = await transacaoVenda.liberadasAoVendedor(req, filial);
	if (liberadas && !liberadas.includes(transacao)) {
		return [`A transação ${transacao} não está liberada para você na empresa ${filial} (Cadastros > Colaboradores > Transações liberadas).`];
	}
	return [];
}

/** POST /ordem_repasse/:id/faturar: prévia ou definitivo (ordem_repasse_faturamento.faturar), com a transação conferida para o usuário. */
async function faturar(req, id, corpo = {}, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	const o = await ordens.ler(codigo, filtroFilial);
	if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${id} não encontrada.`);
	const problemas = await conferirTransacaoDoUsuario(req, corpo, o.filial);
	if (problemas.length) throw invalido(problemas);
	return faturamento.faturar(req, id, { ...corpo, filtroFilial, transaction: opc.transaction });
}

// ------------------------------------------------------------------ estorno da ordem inteira

/**
 * POST /ordem_repasse/:id/estornar (popEstornarOrdemClick + Estornar): desfaz o faturamento definitivo. Travas (409, nesta ordem):
 * título a pagar já pago, título a receber do saldo negativo já recebido ou agrupado, título a pagar agrupado, NFS-e transmitida.
 * A ordem volta para "Em aberto" (não é apagada; o total é mantido), com os itens ligados a ela e em aberto.
 */
async function estornar(req, id, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	return emTransacao(opc, async (t) => {
		const o = await travar(t, codigo, filtroFilial);
		exigirFaturada(o);
		const antes = await estado(t, codigo);
		const r = { ordem: codigo };

		const pagos = await consultar(t, `Select DISTINCT P.CODIGO, TRIM(P.DOCUMENTO) AS DOCUMENTO, P.VALOR_PAGO From contrato_adm_ct_pagar A
			Join ${FIN()}.ct_pagar P On P.CODIGO = A.LIG_CODIGO_CT_PAGAR Where A.LIG_ID_ORDEM_ADM = :ordem And P.VALOR_PAGO > 0`, r);
		if (pagos.length) {
			throw emUso('Atenção! Existem títulos a pagar desta ordem que já foram pagos! Favor fazer os estorno dos mesmos para cancelar este faturamento.',
				{ bloqueados: pagos.map((p) => ({ tipo: 'pagar', codigo: int(p.CODIGO), documento: txt(p.DOCUMENTO), motivo: `pago (${fmt(p.VALOR_PAGO)})` })) });
		}
		const recebidos = await consultar(t, `Select DISTINCT R.CODIGO, TRIM(R.DOCUMENTO) AS DOCUMENTO, R.VALOR_PAGO, COALESCE(R.AGRUP_DESTINO, 0) AS AGRUP
			From contrato_adm_ct_pagar A Join ${FIN()}.ct_receb R On R.CODIGO = A.LIG_CODIGO_CT_RECEB_GERADOR
			Where A.LIG_ID_ORDEM_ADM = :ordem And COALESCE(A.LIG_CODIGO_CT_PAGAR, 0) = 0 And (R.VALOR_PAGO > 0 Or R.AGRUP_DESTINO > 0)`, r);
		if (recebidos.some((x) => num(x.VALOR_PAGO) > 0)) {
			throw emUso('Atenção! Existem títulos a receber desta ordem que já foram recebidos! Favor fazer os estorno dos mesmos para cancelar este faturamento.',
				{ bloqueados: recebidos.filter((x) => num(x.VALOR_PAGO) > 0).map((x) => ({ tipo: 'receber', codigo: int(x.CODIGO), documento: txt(x.DOCUMENTO), motivo: `recebido (${fmt(x.VALOR_PAGO)})` })) });
		}
		const agrupados = await consultar(t, `Select DISTINCT P.CODIGO, TRIM(P.DOCUMENTO) AS DOCUMENTO From contrato_adm_ct_pagar A
			Join ${FIN()}.ct_pagar P On P.CODIGO = A.LIG_CODIGO_CT_PAGAR Where A.LIG_ID_ORDEM_ADM = :ordem And P.AGRUP_DESTINO > 0`, r);
		if (agrupados.length || recebidos.length) {
			throw emUso('Atenção! Existem títulos desta ordem que foram agrupados no financeiro! Favor desfazer o agrupamento para cancelar este faturamento.', {
				bloqueados: [...agrupados.map((p) => ({ tipo: 'pagar', codigo: int(p.CODIGO), documento: txt(p.DOCUMENTO), motivo: 'agrupado' })),
					...recebidos.map((x) => ({ tipo: 'receber', codigo: int(x.CODIGO), documento: txt(x.DOCUMENTO), motivo: 'agrupado' }))],
			});
		}
		const notas = await notasDasPrenotas(t, codigo);
		const transmitidas = notas.filter((n) => NFSE_TRANSMITIDA.includes(n.situacao));
		if (transmitidas.length) {
			throw emUso('Atenção! Existem notas fiscais desta ordem que já foram transmitidas! Favor verificar no gerenciador de faturamentos.',
				{ bloqueados: transmitidas.map((n) => ({ tipo: 'nota', codigo: int(n.nota), documento: String(int(n.numero)), motivo: descreverNota(n) })) });
		}

		const avisos = [];
		// A/D: títulos a pagar ligados à ordem (não pagos e não agrupados: as travas garantem)
		const pagar = (await consultar(t, 'Select DISTINCT LIG_CODIGO_CT_PAGAR AS c From contrato_adm_ct_pagar Where LIG_ID_ORDEM_ADM = :ordem And LIG_CODIGO_CT_PAGAR > 0', r))
			.map((x) => int(x.c));
		const pagarApagados = pagar.length ? await executar(t, `Delete From ${FIN()}.ct_pagar Where CODIGO IN (:pagar) And VALOR_PAGO = 0
			And (AGRUP_DESTINO IS NULL Or AGRUP_DESTINO = 0)`, { pagar }) : 0;
		// B: títulos a receber do saldo negativo
		const receber = (await consultar(t, `Select DISTINCT LIG_CODIGO_CT_RECEB_GERADOR AS c From contrato_adm_ct_pagar Where LIG_ID_ORDEM_ADM = :ordem
			And COALESCE(LIG_ID_PRENOTA, 0) = 0 And COALESCE(LIG_CODIGO_CT_PAGAR, 0) = 0 And LIG_CODIGO_CT_RECEB_GERADOR > 0`, r)).map((x) => int(x.c));
		const receberApagados = receber.length ? await executar(t, `Delete From ${FIN()}.ct_receb Where CODIGO IN (:receber) And VALOR_PAGO = 0
			And (AGRUP_DESTINO IS NULL Or AGRUP_DESTINO = 0)`, { receber }) : 0;
		await executar(t, 'Update contrato_adm_extras Set SITUACAO = \'A\', LIG_ID_MVTO_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem', r);
		// C
		if (txt(o.CONSIDERAR_ALUGUEL_GARANTIDO) === 'S' || txt(o.CONSIDERAR_TITULOS) === 'S') {
			await executar(t, 'Update locacao_parcelas Set SITUACAO_REPASSE = \'A\', LIG_ID_ORDEM_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem', r);
		}
		// D: a ordem volta a "Em aberto" (o total é mantido, como no desktop); os itens continuam ligados à ordem, em aberto
		await executar(t, 'Update ordens_contrato_adm Set SITUACAO = \'A\', DATA_FATURAMENTO = NULL Where ID_ORDEM = :ordem', r);
		await executar(t, 'Update mvto_locacoes Set SITUACAO_REPASSE = \'A\', LIG_ID_MVTO_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem', r);
		await executar(t, 'Update locacao_ct_receb Set SITUACAO_REPASSE = \'A\', LIG_ID_MVTO_REPASSE = 0 Where LIG_ID_ORDEM_CONTRATO_ADM = :ordem', r);
		await executar(t, `Update locacao_faturloja Set SITUACAO_REPASSE = 'A' Where LIG_ID_MVTO_LOCA IN (Select M.ID_CONTROLE From mvto_locacoes M
			Where M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem And M.TIPO_LANCAMENTO IN ('FT', 'F'))`, r);
		await executar(t, `Update locacao_extras Set SITUACAO_REPASSE = 'A' Where LIG_ID_MVTO_LOCA IN (Select M.ID_CONTROLE From mvto_locacoes M
			Where M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem And M.TIPO_LANCAMENTO IN ('EX', 'E'))`, r);
		// E: ligações, notas (não transmitidas), movimento e pré-notas
		await executar(t, 'Delete From contrato_adm_ct_pagar Where LIG_ID_ORDEM_ADM = :ordem', r);
		const notasApagadas = await apagarNotas(t, notas.map((n) => n.nota));
		if (notas.length) avisos.push(`${notas.length} nota(s) fiscal(is) não transmitida(s) da ordem foram excluídas: ${notas.map(descreverNota).join('; ')}.`);
		const lancamentos = await executar(t, 'Delete From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem', r);
		const prenotas = await executar(t, 'Delete From prenota_servico Where LIG_ID_ORDEM_ADM = :ordem', r);
		if (pagarApagados < pagar.length) avisos.push(`${pagar.length - pagarApagados} título(s) a pagar não foram excluídos (pagos ou agrupados enquanto o estorno era feito).`);
		if (receberApagados < receber.length) avisos.push(`${receber.length - receberApagados} título(s) a receber não foram excluídos.`);

		const depois = await estado(t, codigo);
		return {
			codigo: id, numero: codigo, descricao: o.DESCRICAO, antes, depois, avisos,
			situacao: await situacaoAtual(t, codigo), excluidos: { titulos_pagar: pagarApagados, titulos_receber: receberApagados, notas: notasApagadas, lancamentos, prenotas },
			message: `Estorno realizado com sucesso! A ordem ${codigo} voltou para "Em aberto": ${pagarApagados} título(s) a pagar, ${receberApagados} a receber, `
				+ `${lancamentos} lançamento(s) e ${prenotas} pré-nota(s) excluídos.`,
			logs: [['5', `IMOBILIARIA - Estorno Ordem Repasse nr. ${codigo}`]],
		};
	});
}

// ------------------------------------------------------------------ estorno por proprietário

/*
 * Os quatro menus do desktop ("Estorno individual" das abas Aluguel garantido, Títulos recebidos, Repasse do faturamento de loja e
 * Repasse de extras) estornam o repasse de UM proprietário da ordem; a aba só decide quais proprietários aparecem (os que têm itens
 * dela) e o nome que vai para o log. `sql`: proprietários da aba na ordem, com a quantidade de itens.
 */
const ESTORNOS = {
	garantidos: {
		rotulo: 'Aluguel garantido', aba: 'Garantidos', campoNome: 'razao',
		descricao: 'Proprietários com aluguel garantido repassado na ordem',
		sql: (contrato) => `Select M.LIG_ID_PROPRIETARIO AS proprietario, COUNT(DISTINCT LR.ID_LIGACAO) AS itens, SUM(M.VALOR) AS valor_itens
			From locacao_ct_receb LR Join mvto_locacoes M On M.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA
			Where LR.LIG_ID_ORDEM_CONTRATO_ADM = :ordem And LR.DECIMO = 'N' And M.TIPO_LANCAMENTO = 'P' And M.REPASSAR = 'S'
			And EXISTS (Select 1 From contrato_adm A Where A.LIG_ID_IMOVEL = M.LIG_ID_IMOVEL And A.TIPO_IMOVEL = M.TIPO_IMOVEL And A.ALUGUEL_GARANTIDO = '${contrato}')
			${contrato === 'N' ? 'And LR.BAIXA_PARCIAL = \'N\' And LR.LIG_CODIGO_CT_RECEB <> 0' : ''}
			Group by M.LIG_ID_PROPRIETARIO`,
		contrato: 'S',
	},
	recebidos: {
		rotulo: 'Títulos recebidos', aba: 'Recebidos', campoNome: 'razao',
		descricao: 'Proprietários com títulos recebidos (aluguel não garantido) repassados na ordem',
		contrato: 'N',
	},
	faturloja: {
		rotulo: 'Repasse do faturamento de loja', aba: 'Repasse Fatur.Loja', campoNome: 'nome',
		descricao: 'Proprietários com faturamento de loja repassado na ordem',
		sql: () => `Select M.LIG_ID_PROPRIETARIO AS proprietario, COUNT(*) AS itens, SUM(M.VALOR) AS valor_itens From mvto_locacoes M
			Where M.LIG_ID_ORDEM_ADM = :ordem And M.TIPO_LANCAMENTO IN ('FT', 'F') And M.REPASSAR = 'S' Group by M.LIG_ID_PROPRIETARIO`,
	},
	repasse_extras: {
		rotulo: 'Repasse de extras', aba: 'Repasse Extra', campoNome: 'nome',
		descricao: 'Proprietários com extras da locação repassados na ordem',
		sql: () => `Select M.LIG_ID_PROPRIETARIO AS proprietario, COUNT(*) AS itens, SUM(M.VALOR) AS valor_itens From mvto_locacoes M
			Where M.LIG_ID_ORDEM_ADM = :ordem And M.TIPO_LANCAMENTO IN ('EX', 'E') And M.REPASSAR = 'S' Group by M.LIG_ID_PROPRIETARIO`,
	},
};
ESTORNOS.recebidos.sql = ESTORNOS.garantidos.sql;
const TIPOS_ESTORNO = Object.keys(ESTORNOS);

function tipoEstorno(tipo) {
	const e = ESTORNOS[tipo];
	if (!e) throw new ErroOrdem('nao_encontrado', `Estorno "${tipo}" desconhecido. Use: ${TIPOS_ESTORNO.join(', ')}.`);
	return e;
}

/** Títulos do proprietário na ordem: pelas pré-notas dele, pelo movimento dele ou pelo fornecedor do título a pagar. */
async function titulosDoProprietario(t, ordem, proprietario) {
	return consultar(t, `Select L.ID_LIGACAO, COALESCE(L.LIG_CODIGO_CT_PAGAR, 0) AS PAGAR, COALESCE(L.LIG_CODIGO_CT_RECEB_GERADOR, 0) AS GERADOR,
			COALESCE(L.LIG_ID_PRENOTA, 0) AS PRENOTA, COALESCE(L.LIG_ID_MVTO_ADM, 0) AS MVTO,
			P.CODIGO AS P_CODIGO, TRIM(P.DOCUMENTO) AS P_DOCUMENTO, P.VALOR AS P_VALOR, P.VALOR_PAGO AS P_PAGO, COALESCE(P.AGRUP_DESTINO, 0) AS P_AGRUP,
			R.CODIGO AS R_CODIGO, TRIM(R.DOCUMENTO) AS R_DOCUMENTO, R.VALOR AS R_VALOR, R.VALOR_PAGO AS R_PAGO, COALESCE(R.AGRUP_DESTINO, 0) AS R_AGRUP
		From contrato_adm_ct_pagar L
		Left Join ${FIN()}.ct_pagar P On P.CODIGO = L.LIG_CODIGO_CT_PAGAR And L.LIG_CODIGO_CT_PAGAR > 0
		Left Join ${FIN()}.ct_receb R On R.CODIGO = L.LIG_CODIGO_CT_RECEB_GERADOR And COALESCE(L.LIG_CODIGO_CT_PAGAR, 0) = 0 And L.LIG_CODIGO_CT_RECEB_GERADOR > 0
		Where L.LIG_ID_ORDEM_ADM = :ordem And (
			(L.LIG_ID_PRENOTA > 0 And L.LIG_ID_PRENOTA IN (Select S.ID From prenota_servico S Where S.LIG_ID_ORDEM_ADM = :ordem And S.LIG_ID_PROPRIETARIO = :proprietario))
			Or (L.LIG_ID_MVTO_ADM > 0 And L.LIG_ID_MVTO_ADM IN (Select M.ID_CONTROLE From mvto_contrato_adm M Where M.LIG_ID_ORDEM_ADM = :ordem And M.LIG_ID_PROPRIETARIO = :proprietario))
			Or (L.LIG_CODIGO_CT_PAGAR > 0 And P.FORNECEDOR = :proprietario))
		Order by L.ID_LIGACAO`, { ordem, proprietario });
}

/** O que impede estornar o proprietário (título pago/recebido ou agrupado, NFS-e transmitida) e os dados para a confirmação. */
async function situacaoDoProprietario(t, ordem, proprietario) {
	const ligacoes = await titulosDoProprietario(t, ordem, proprietario);
	const notas = await notasDasPrenotas(t, ordem, proprietario);
	const motivos = [];
	const pagar = new Map();
	const receber = new Map();
	for (const l of ligacoes) {
		if (int(l.P_CODIGO)) pagar.set(int(l.P_CODIGO), l);
		if (int(l.R_CODIGO)) receber.set(int(l.R_CODIGO), l);
	}
	for (const l of pagar.values()) {
		if (num(l.P_PAGO) !== 0) motivos.push(`o título a pagar ${l.P_DOCUMENTO} já foi pago (${fmt(l.P_PAGO)})`);
		else if (int(l.P_AGRUP) > 0) motivos.push(`o título a pagar ${l.P_DOCUMENTO} foi agrupado no financeiro`);
	}
	for (const l of receber.values()) {
		if (num(l.R_PAGO) !== 0) motivos.push(`o título a receber ${l.R_DOCUMENTO} (saldo negativo) já foi recebido (${fmt(l.R_PAGO)})`);
		else if (int(l.R_AGRUP) > 0) motivos.push(`o título a receber ${l.R_DOCUMENTO} (saldo negativo) foi agrupado no financeiro`);
	}
	for (const n of notas) if (NFSE_TRANSMITIDA.includes(n.situacao)) motivos.push(`a nota fiscal deste repasse já foi transmitida (${descreverNota(n)})`);
	const documentos = [...pagar.values()].map((l) => l.P_DOCUMENTO).concat([...receber.values()].map((l) => l.R_DOCUMENTO));
	return {
		ligacoes, notas, motivos, pagar: [...pagar.keys()], receber: [...receber.keys()], documentos,
		valor: centavos([...pagar.values()].reduce((s, l) => s + num(l.P_VALOR), 0) - [...receber.values()].reduce((s, l) => s + num(l.R_VALOR), 0)),
	};
}

const nomesProprietarios = async (t, codigos) => {
	if (!codigos.length) return new Map();
	const linhas = await consultar(t, `Select CODIGO, TRIM(RAZAO_SOCIAL) AS RAZAO, TRIM(NOME_FANTASIA) AS FANTASIA, TRIM(CNPJ) AS CNPJ From ${PUB()}.cad_forn Where CODIGO IN (:codigos)`,
		{ codigos });
	return new Map(linhas.map((l) => [int(l.CODIGO), { razao: txt(l.RAZAO), fantasia: txt(l.FANTASIA), documento: txt(l.CNPJ) }]));
};

/** Proprietários da aba na ordem, com títulos, notas e o que impede estornar cada um. */
async function listarEstornaveis(t, codigo, tipo) {
	const e = tipoEstorno(tipo);
	const linhas = await consultar(t, e.sql(e.contrato), { ordem: codigo });
	const nomes = await nomesProprietarios(t, linhas.map((l) => int(l.proprietario)));
	const itens = [];
	for (const l of linhas) {
		const prop = int(l.proprietario);
		const s = await situacaoDoProprietario(t, codigo, prop);
		const [mv] = await consultar(t, 'Select COUNT(*) AS n From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :prop', { ordem: codigo, prop });
		const nome = nomes.get(prop) || { razao: '', fantasia: '', documento: '' };
		itens.push({
			id: prop, proprietario: prop,
			titulo: nome.razao || nome.fantasia || `Proprietário ${prop}`,
			subtitulo: [s.documentos.length ? `Título(s): ${s.documentos.join(', ')}` : 'Sem título gerado', nome.documento].filter(Boolean).join(' · '),
			valor: s.valor, documentos: s.documentos, documento: nome.documento, fantasia: nome.fantasia,
			itens: int(l.itens), valor_itens: centavos(l.valor_itens), lancamentos: int(mv.n),
			notas: s.notas.map((n) => ({ codigo: int(n.nota), numero: int(n.numero), situacao: n.situacao, descricao: descreverNota(n) })),
			bloqueado: s.motivos.length > 0, motivos: s.motivos,
		});
	}
	return itens.sort((a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR'));
}

/** GET /ordem_repasse/:id/estornos/:tipo. */
async function estornaveis(id, tipo, filtroFilial = '', opc = {}) {
	const e = tipoEstorno(tipo);
	const codigo = ordens.codigoReal(id);
	return emTransacao(opc, async (t) => {
		const [o] = await consultar(t, `Select O.ID_ORDEM, COALESCE(O.SITUACAO, 'A') AS SITUACAO, TRIM(O.DESCRICAO) AS DESCRICAO From ordens_contrato_adm O
			Where O.ID_ORDEM = :codigo ${filtroFilial}`, { codigo });
		if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${id} não encontrada.`);
		const data = await listarEstornaveis(t, codigo, tipo);
		const faturada = txt(o.SITUACAO) === 'F';
		return {
			tipo, rotulo: e.rotulo, descricao: e.descricao, faturada, situacao: txt(o.SITUACAO) || 'A', itens: data,
			aviso: faturada ? '' : 'Esta Ordem não foi faturada definitivamente!',
			data, total: data.length,
		};
	});
}

/** Desfaz o repasse de um proprietário na ordem (EstornarIndividual, corrigido). */
async function estornarProprietario(t, o, prop, s) {
	const ordem = int(o.ID_ORDEM);
	const r = { ordem, prop };
	// 1-2: títulos e ligações (as travas garantem que nenhum está pago nem agrupado)
	if (s.pagar.length) await executar(t, `Delete From ${FIN()}.ct_pagar Where CODIGO IN (:lista) And VALOR_PAGO = 0 And (AGRUP_DESTINO IS NULL Or AGRUP_DESTINO = 0)`, { lista: s.pagar });
	if (s.receber.length) await executar(t, `Delete From ${FIN()}.ct_receb Where CODIGO IN (:lista) And VALOR_PAGO = 0 And (AGRUP_DESTINO IS NULL Or AGRUP_DESTINO = 0)`, { lista: s.receber });
	const ligacoes = s.ligacoes.map((l) => int(l.ID_LIGACAO));
	if (ligacoes.length) await executar(t, 'Delete From contrato_adm_ct_pagar Where ID_LIGACAO IN (:ligacoes)', { ligacoes });
	// 3: notas (não transmitidas) de todas as pré-notas do proprietário
	await apagarNotas(t, s.notas.map((n) => n.nota));
	// 5: parcelas do movimento (só se nenhum outro proprietário da ordem repassou a mesma parcela)
	const mvtos = await consultar(t, `Select ID_CONTROLE, PARCELA, COALESCE(LIG_ID_LOCACAO, 0) AS LOC, COALESCE(LIG_ID_IMOVEL, 0) AS IMOVEL, TIPO_IMOVEL
		From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :prop And TIPO_LANCAMENTO NOT IN ('TA', 'IR')`, r);
	for (const m of mvtos) {
		const cond = [];
		const rp = { ordem, prop, parcela: int(m.PARCELA), loc: int(m.LOC), imovel: int(m.IMOVEL), tipo: txt(m.TIPO_IMOVEL) };
		if (rp.loc > 0) cond.push('LIG_ID_LOCACAO = :loc');
		if (rp.imovel > 0) cond.push('LIG_ID_IMOVEL = :imovel And TIPO_IMOVEL = :tipo');
		await executar(t, `Update locacao_parcelas Set SITUACAO_REPASSE = 'A', LIG_ID_ORDEM_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem And PARCELA = :parcela
			${cond.map((c) => `And ${c}`).join(' ')}
			And NOT EXISTS (Select 1 From mvto_contrato_adm X Where X.LIG_ID_ORDEM_ADM = :ordem And X.LIG_ID_PROPRIETARIO <> :prop And X.PARCELA = :parcela
				${rp.loc > 0 ? 'And X.LIG_ID_LOCACAO = :loc' : ''} ${rp.imovel > 0 ? 'And X.LIG_ID_IMOVEL = :imovel' : ''})`, rp);
	}
	// extras do proprietário e ligações título x movimento dele saem da ordem
	await executar(t, 'Update contrato_adm_extras Set SITUACAO = \'A\', LIG_ID_MVTO_ADM = 0, LIG_ID_ORDEM_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :prop', r);
	await executar(t, `Update locacao_ct_receb LR Set LR.SITUACAO_REPASSE = 'A', LR.LIG_ID_MVTO_REPASSE = 0, LR.LIG_ID_ORDEM_CONTRATO_ADM = 0
		Where LR.LIG_ID_ORDEM_CONTRATO_ADM = :ordem And (LR.LIG_ID_PROPRIETARIO = :prop
			Or EXISTS (Select 1 From mvto_locacoes X Where X.ID_CONTROLE = LR.LIG_ID_MVTO_LOCA And X.LIG_ID_PROPRIETARIO = :prop))`, r);
	// 6-7: faturamento de loja e extras da locação em aberto; movimento da locação desligado da ordem
	await executar(t, `Update locacao_faturloja Set SITUACAO_REPASSE = 'A' Where LIG_ID_MVTO_LOCA IN (Select M.ID_CONTROLE From mvto_locacoes M
		Where M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem And M.LIG_ID_PROPRIETARIO = :prop And M.TIPO_LANCAMENTO IN ('FT', 'F'))`, r);
	await executar(t, `Update locacao_extras Set SITUACAO_REPASSE = 'A' Where LIG_ID_MVTO_LOCA IN (Select M.ID_CONTROLE From mvto_locacoes M
		Where M.REPASSAR = 'S' And M.LIG_ID_ORDEM_ADM = :ordem And M.LIG_ID_PROPRIETARIO = :prop And M.TIPO_LANCAMENTO IN ('EX', 'E'))`, r);
	await executar(t, 'Update mvto_locacoes Set SITUACAO_REPASSE = \'A\', LIG_ID_MVTO_ADM = 0, LIG_ID_ORDEM_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :prop', r);
	// 8-9: todo o movimento e todas as pré-notas do proprietário
	const lancamentos = await executar(t, 'Delete From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :prop', r);
	const prenotas = await executar(t, 'Delete From prenota_servico Where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PROPRIETARIO = :prop', r);
	return { lancamentos, prenotas };
}

/** Libera os itens que ainda apontam para a ordem e a exclui (ordem que ficou sem movimento no estorno individual). */
async function excluirOrdemVazia(t, ordem) {
	const r = { ordem };
	await executar(t, 'Update contrato_adm_extras Set SITUACAO = \'A\', LIG_ID_MVTO_ADM = 0, LIG_ID_ORDEM_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem', r);
	await executar(t, 'Update locacao_ct_receb Set LIG_ID_ORDEM_CONTRATO_ADM = 0, LIG_ID_MVTO_REPASSE = 0, SITUACAO_REPASSE = \'A\' Where LIG_ID_ORDEM_CONTRATO_ADM = :ordem', r);
	await executar(t, 'Update locacao_parcelas Set SITUACAO_REPASSE = \'A\', LIG_ID_MVTO_ADM = 0, LIG_ID_ORDEM_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem', r);
	await executar(t, `Update locacao_faturloja Set SITUACAO_REPASSE = 'A' Where LIG_ID_MVTO_LOCA IN (Select ID_CONTROLE From mvto_locacoes
		Where TIPO_LANCAMENTO IN ('FT', 'F') And REPASSAR = 'S' And LIG_ID_ORDEM_ADM = :ordem)`, r);
	await executar(t, `Update locacao_extras Set SITUACAO_REPASSE = 'A' Where LIG_ID_MVTO_LOCA IN (Select ID_CONTROLE From mvto_locacoes
		Where TIPO_LANCAMENTO IN ('EX', 'E') And REPASSAR = 'S' And LIG_ID_ORDEM_ADM = :ordem)`, r);
	await executar(t, 'Update mvto_locacoes Set SITUACAO_REPASSE = \'A\', LIG_ID_ORDEM_ADM = 0, LIG_ID_MVTO_ADM = 0 Where LIG_ID_ORDEM_ADM = :ordem', r);
	await executar(t, 'Delete From prenota_servico Where LIG_ID_ORDEM_ADM = :ordem And LIG_CODIGO_NF = 0', r);
	await executar(t, 'Delete From ordens_contrato_adm_filtro Where LIG_ID_ORDEM = :ordem', r);
	await executar(t, 'Delete From ordens_contrato_adm Where ID_ORDEM = :ordem', r);
}

/**
 * POST /ordem_repasse/:id/estornos/:tipo { ids: [proprietários] }: estorna o repasse de cada proprietário, tudo ou nada (409 com
 * `bloqueados` se algum tem título pago/agrupado ou NFS-e transmitida). Depois: sem movimento definitivo a ordem volta a "Em aberto"
 * com total zero; sem nenhum movimento ela é excluída (como no desktop); senão o total é recalculado.
 */
async function estornarIndividual(id, tipo, corpo = {}, filtroFilial = '', opc = {}) {
	const e = tipoEstorno(tipo);
	const codigo = ordens.codigoReal(id);
	const pedidos = listaInt(corpo.ids !== undefined ? corpo.ids : (corpo.proprietarios !== undefined ? corpo.proprietarios : corpo.proprietario));
	if (!pedidos.length) throw invalido(['Informe os proprietários a estornar (ids).']);
	return emTransacao(opc, async (t) => {
		const o = await travar(t, codigo, filtroFilial);
		exigirFaturada(o);
		const antes = await estado(t, codigo);
		const disponiveis = new Map((await listarEstornaveis(t, codigo, tipo)).map((x) => [x.proprietario, x]));
		const fora = pedidos.filter((p) => !disponiveis.has(p));
		if (fora.length) throw invalido([`Proprietário(s) ${fora.join(', ')} sem itens de "${e.rotulo}" nesta ordem.`]);
		const bloqueados = pedidos.map((p) => disponiveis.get(p)).filter((x) => x.bloqueado)
			.map((x) => ({ proprietario: x.proprietario, nome: x.titulo, motivos: x.motivos }));
		if (bloqueados.length) {
			throw emUso(`Nenhum proprietário foi estornado. Não é possível estornar: ${bloqueados.map((b) => `${b.nome} (${b.motivos.join('; ')})`).join(' | ')}. `
				+ 'Estorne a baixa ou desfaça o agrupamento dos títulos e verifique as notas no gerenciador de faturamentos.', { bloqueados });
		}
		const estornados = [];
		const logs = [];
		for (const prop of pedidos) {
			const item = disponiveis.get(prop);
			const s = await situacaoDoProprietario(t, codigo, prop);
			const feito = await estornarProprietario(t, o, prop, s);
			const documento = s.documentos.join(', ');
			estornados.push({ proprietario: prop, nome: item.titulo, documento, valor: s.valor, ...feito });
			logs.push(['5', `IMOBILIARIA - ESTORNO INDIVIDUAL REPASSE. Ordem Repasse: ${codigo}( ${e.aba} ), Documento: ${documento},  Valor: ${fmt(s.valor)}, Proprietário: ${item.titulo}`]);
		}
		const avisos = [];
		const [def] = await consultar(t, 'Select ID_CONTROLE From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem And DEFINITIVO = \'S\' Limit 1', { ordem: codigo });
		if (!def) await executar(t, 'Update ordens_contrato_adm Set SITUACAO = \'A\', TOTAL_VALOR = 0, DATA_FATURAMENTO = NULL Where ID_ORDEM = :ordem', { ordem: codigo });
		const [qualquer] = await consultar(t, 'Select ID_CONTROLE From mvto_contrato_adm Where LIG_ID_ORDEM_ADM = :ordem Limit 1', { ordem: codigo });
		let ordemExcluida = false;
		if (!qualquer) {
			const [lig] = await consultar(t, 'Select COUNT(*) AS n From contrato_adm_ct_pagar Where LIG_ID_ORDEM_ADM = :ordem', { ordem: codigo });
			const [nf] = await consultar(t, 'Select COUNT(*) AS n From prenota_servico Where LIG_ID_ORDEM_ADM = :ordem And LIG_CODIGO_NF > 0', { ordem: codigo });
			if (int(lig.n) || int(nf.n)) {
				avisos.push('A ordem ficou sem movimento, mas ainda tem títulos ou notas ligados a outros proprietários: ela não foi excluída e voltou para "Em aberto".');
			} else {
				await excluirOrdemVazia(t, codigo);
				ordemExcluida = true;
				logs.push(['3', `IMOBILIARIA: EXCLUSÃO ORDEM REPASSE NR. ${codigo} (ficou sem movimento após o estorno individual)`]);
			}
		}
		let total = 0;
		if (!ordemExcluida) {
			total = await faturamento.calcularTotal(t, codigo);
			await executar(t, 'Update ordens_contrato_adm Set TOTAL_VALOR = :total Where ID_ORDEM = :ordem', { total: total.toFixed(2), ordem: codigo });
		}
		const depois = await estado(t, codigo);
		const nomes = estornados.map((x) => x.nome).join(', ');
		return {
			codigo: id, numero: codigo, descricao: o.DESCRICAO, tipo, situacao: await situacaoAtual(t, codigo), estornados, ordem_excluida: ordemExcluida, total_valor: total, antes, depois, avisos, logs,
			message: `Estorno individual realizado com sucesso! ${estornados.length === 1 ? `Proprietário ${nomes}` : `${estornados.length} proprietários`} estornado(s) da ordem ${codigo}.`
				+ (ordemExcluida ? ' A ordem ficou sem movimento e foi excluída.' : ''),
		};
	});
}

// ------------------------------------------------------------------ recalcular pré-nota, total e ligação

/**
 * POST /ordem_repasse/:id/recalcular_prenota { proprietario? }: refaz as pré-notas (GerarPreNotaServico) de cada proprietário que tem
 * pré-nota na ordem (ou só do informado), com os dados da nota da primeira pré-nota; definitivo se a ordem está faturada. Recusa (409)
 * se alguma das pré-notas já tem NFS-e. As ligações com os títulos passam para a pré-nota nova; o título a pagar não muda (aviso se o
 * repasse novo for diferente) e o total da ordem também não (use recalcular_total).
 */
async function recalcularPrenota(id, corpo = {}, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	const filtroProp = int(corpo.proprietario);
	return emTransacao(opc, async (t) => {
		const o = await travar(t, codigo, filtroFilial);
		const antes = await estado(t, codigo);
		const lista = await consultar(t, `Select S.ID, S.LIG_ID_PROPRIETARIO, S.LIG_CODIGO_NF From prenota_servico S
			Where S.LIG_ID_ORDEM_ADM = :ordem ${filtroProp ? 'And S.LIG_ID_PROPRIETARIO = :prop' : ''} Order by S.ID`, { ordem: codigo, prop: filtroProp });
		if (!lista.length) {
			throw invalido([filtroProp ? `O proprietário ${filtroProp} não tem pré-nota nesta ordem.` : 'Esta ordem não tem pré-notas para recalcular. Faça a prévia ou o faturamento.']);
		}
		if (lista.some((p) => int(p.LIG_CODIGO_NF) > 0)) throw emUso('Já foi gerada a NFSe desta ordem!');
		const nf = await prenota.dadosNotaDaOrdem(t, codigo);
		if (!nf) throw invalido(['A transação da primeira pré-nota da ordem não existe mais: refaça a prévia ou o faturamento com os dados da nota.']);
		const definitivo = o.SITUACAO === 'F';
		const props = [...new Set(lista.map((p) => int(p.LIG_ID_PROPRIETARIO)))];
		const avisos = [];
		const logs = [];
		const recalculadas = [];
		for (const prop of props) {
			const antigas = lista.filter((p) => int(p.LIG_ID_PROPRIETARIO) === prop).map((p) => int(p.ID));
			const saida = await prenota.gerarPreNotas(t, o, { definitivo, proprietario: prop, nf });
			avisos.push(...saida.avisos);
			logs.push(...saida.logs);
			const nova = saida.ids[0] || 0;
			if (nova) {
				await executar(t, 'Update contrato_adm_ct_pagar Set LIG_ID_PRENOTA = :nova Where LIG_ID_ORDEM_ADM = :ordem And LIG_ID_PRENOTA IN (:antigas)',
					{ nova, ordem: codigo, antigas });
				const [pn] = await consultar(t, 'Select TOTAL_REPASSE From prenota_servico Where ID = :nova', { nova });
				const titulos = await consultar(t, `Select DISTINCT P.CODIGO, TRIM(P.DOCUMENTO) AS DOCUMENTO, P.VALOR From contrato_adm_ct_pagar L
					Join ${FIN()}.ct_pagar P On P.CODIGO = L.LIG_CODIGO_CT_PAGAR Where L.LIG_ID_ORDEM_ADM = :ordem And L.LIG_ID_PRENOTA = :nova`, { ordem: codigo, nova });
				for (const tp of titulos) {
					if (Math.abs(num(tp.VALOR) - num(pn && pn.TOTAL_REPASSE)) >= 0.005) {
						avisos.push(`O título a pagar ${txt(tp.DOCUMENTO)} continua com ${fmt(tp.VALOR)}; o repasse recalculado do proprietário ${prop} é ${fmt(pn && pn.TOTAL_REPASSE)}.`);
					}
				}
			}
			recalculadas.push({ proprietario: prop, prenotas_antigas: antigas, prenota: nova });
		}
		logs.push(['5', `IMOBILIARIA: RECÁLCULO DA PRE-NOTA ORDEM REPASSE NR. ${codigo} Proprietarios recalculadas: ${props.join(', ')}`]);
		const total = await faturamento.calcularTotal(t, codigo);
		if (Math.abs(total - num(o.TOTAL_VALOR)) >= 0.005) avisos.push(`O total da ordem (${fmt(o.TOTAL_VALOR)}) ficou diferente do recalculado (${fmt(total)}): use "Recalcular total" para atualizá-lo.`);
		const depois = await estado(t, codigo);
		return {
			codigo: id, numero: codigo, descricao: o.DESCRICAO, situacao: await situacaoAtual(t, codigo), recalculadas, antes, depois, avisos, logs,
			message: `Operação realizada com sucesso! ${recalculadas.filter((x) => x.prenota).length} pré-nota(s) recalculada(s) na ordem ${codigo}.`,
		};
	});
}

/** POST /ordem_repasse/:id/recalcular_total: grava em TOTAL_VALOR o total pelo movimento e pelas pré-notas (qrySoma do desktop). */
async function recalcularTotal(id, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	return emTransacao(opc, async (t) => {
		const o = await travar(t, codigo, filtroFilial);
		const antes = await estado(t, codigo);
		const total = await faturamento.calcularTotal(t, codigo);
		await executar(t, 'Update ordens_contrato_adm Set TOTAL_VALOR = :total Where ID_ORDEM = :ordem', { total: total.toFixed(2), ordem: codigo });
		const depois = await estado(t, codigo);
		const anterior = centavos(o.TOTAL_VALOR);
		return {
			codigo: id, numero: codigo, descricao: o.DESCRICAO, situacao: await situacaoAtual(t, codigo), total_anterior: anterior, total_valor: total, antes, depois, avisos: [],
			logs: anterior !== total ? [['5', `IMOBILIARIA: RECÁLCULO DO TOTAL DA ORDEM REPASSE NR. ${codigo}: ${fmt(anterior)} PARA ${fmt(total)}`]] : [],
			message: anterior !== total ? `Operação realizada com sucesso! Total da ordem ${codigo}: ${fmt(anterior)} → ${fmt(total)}.` : `O total da ordem ${codigo} já estava certo (${fmt(total)}).`,
		};
	});
}

/**
 * POST /ordem_repasse/:id/corrigir_ligacao: para cada pré-nota da ordem sem ligação com título, liga a ela o título a pagar do mesmo
 * proprietário cuja ligação aponta para uma pré-nota que não existe mais (o que sobra de um recálculo de pré-nota feito no desktop).
 */
async function corrigirLigacao(id, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	return emTransacao(opc, async (t) => {
		const o = await travar(t, codigo, filtroFilial);
		const pns = await consultar(t, 'Select ID, LIG_ID_PROPRIETARIO From prenota_servico Where LIG_ID_ORDEM_ADM = :ordem Order by ID', { ordem: codigo });
		const atuais = new Set(pns.map((p) => int(p.ID)));
		const ligs = await consultar(t, `Select L.ID_LIGACAO, COALESCE(L.LIG_ID_PRENOTA, 0) AS PRENOTA, L.LIG_CODIGO_CT_PAGAR, P.FORNECEDOR, TRIM(P.DOCUMENTO) AS DOCUMENTO
			From contrato_adm_ct_pagar L Left Join ${FIN()}.ct_pagar P On P.CODIGO = L.LIG_CODIGO_CT_PAGAR
			Where L.LIG_ID_ORDEM_ADM = :ordem Order by L.ID_LIGACAO`, { ordem: codigo });
		const corrigidas = [];
		const semTitulo = [];
		const usadas = new Set();
		for (const p of pns) {
			const idPn = int(p.ID);
			const prop = int(p.LIG_ID_PROPRIETARIO);
			if (ligs.some((l) => int(l.PRENOTA) === idPn)) continue;
			const l = ligs.find((x) => !usadas.has(int(x.ID_LIGACAO)) && int(x.LIG_CODIGO_CT_PAGAR) > 0 && int(x.FORNECEDOR) === prop
				&& int(x.PRENOTA) > 0 && !atuais.has(int(x.PRENOTA)));
			if (!l) { semTitulo.push(prop); continue; }
			usadas.add(int(l.ID_LIGACAO));
			await executar(t, 'Update contrato_adm_ct_pagar Set LIG_ID_PRENOTA = :pn Where ID_LIGACAO = :lig', { pn: idPn, lig: int(l.ID_LIGACAO) });
			corrigidas.push({ ligacao: int(l.ID_LIGACAO), proprietario: prop, ct_pagar: int(l.LIG_CODIGO_CT_PAGAR), documento: txt(l.DOCUMENTO), prenota_antes: int(l.PRENOTA), prenota_depois: idPn });
		}
		return {
			codigo: id, numero: codigo, descricao: o.DESCRICAO, situacao: await situacaoAtual(t, codigo), corrigidas, sem_titulo: semTitulo, avisos: semTitulo.length ? [`Pré-nota sem título para corrigir: proprietário(s) ${semTitulo.join(', ')}.`] : [],
			logs: corrigidas.map((c) => ['5', `IMOBILIARIA: CORREÇÃO DA LIGAÇÃO, ORDEM REPASSE NR. ${codigo}, Contas a pagar: ${c.ct_pagar}, Prenota: ${c.prenota_depois}`]),
			message: corrigidas.length ? `${corrigidas.length} ligação(ões) de título corrigida(s) na ordem ${codigo}.` : `Nenhuma ligação a corrigir na ordem ${codigo}.`,
		};
	});
}

// ------------------------------------------------------------------ IBS/CBS das pré-notas

/* Campo da API → coluna de prenota_servico_ibscbs → parâmetro de prenota.SET_IBSCBS; `entrada`: o usuário pode alterar. */
const CAMPOS_IBS = [
	['situacao_tributaria', 'SITUACAO_TRIBUTARIA_IBSCBS', 'situacao', 'cst', true],
	['classificacao_tributaria', 'CLASSIFICACAO_TRIBUTARIA_IBSCBS', 'classificacao', 'texto', true],
	['base', 'VALOR_BASE_CALCULO', 'base', 'valor', false],
	['aliquota_ibs_estadual', 'ALIQUOTA_IBS_ESTADUAL', 'aIbsE', 'perc', true],
	['aliquota_ibs_municipal', 'ALIQUOTA_IBS_MUNICIPAL', 'aIbsM', 'perc', true],
	['aliquota_cbs', 'ALIQUOTA_CBS', 'aCbs', 'perc', true],
	['reducao_ibs_estadual', 'REDUCAO_ALIQUOTA_IBS_ESTADUAL', 'rIbsE', 'perc', true],
	['reducao_ibs_municipal', 'REDUCAO_ALIQUOTA_IBS_MUNICIPAL', 'rIbsM', 'perc', true],
	['reducao_cbs', 'REDUCAO_ALIQUOTA_CBS', 'rCbs', 'perc', true],
	['aliquota_efetiva_ibs_estadual', 'ALIQUOTA_EFETIVA_IBS_ESTADUAL', 'eIbsE', 'perc', false],
	['aliquota_efetiva_ibs_municipal', 'ALIQUOTA_EFETIVA_IBS_MUNICIPAL', 'eIbsM', 'perc', false],
	['aliquota_efetiva_cbs', 'ALIQUOTA_EFETIVA_CBS', 'eCbs', 'perc', false],
	['diferimento_ibs_estadual', 'DIFERIMENTO_IBS_ESTADUAL', 'dIbsE', 'perc', true],
	['diferimento_ibs_municipal', 'DIFERIMENTO_IBS_MUNICIPAL', 'dIbsM', 'perc', true],
	['diferimento_cbs', 'DIFERIMENTO_CBS', 'dCbs', 'perc', true],
	['devolucao_ibs_estadual', 'DEVOLUCAO_IBS_ESTADUAL', 'devIbsE', 'sn', true],
	['devolucao_ibs_municipal', 'DEVOLUCAO_IBS_MUNICIPAL', 'devIbsM', 'sn', true],
	['devolucao_cbs', 'DEVOLUCAO_CBS', 'devCbs', 'sn', true],
	['valor_ibs_estadual', 'VALOR_IBS_ESTADUAL', 'vIbsE', 'valor', false],
	['valor_ibs_municipal', 'VALOR_IBS_MUNICIPAL', 'vIbsM', 'valor', false],
	['valor_cbs', 'VALOR_CBS', 'vCbs', 'valor', false],
	['valor_diferimento_ibs_estadual', 'VALOR_DIFERIMENTO_IBS_ESTADUAL', 'vdIbsE', 'valor', false],
	['valor_diferimento_ibs_municipal', 'VALOR_DIFERIMENTO_IBS_MUNICIPAL', 'vdIbsM', 'valor', false],
	['valor_diferimento_cbs', 'VALOR_DIFERIMENTO_CBS', 'vdCbs', 'valor', false],
	['situacao_tributaria_regular', 'SITUACAO_TRIBUTARIA_REGULAR_ID', 'sitReg', 'cst', true],
	['classificacao_tributaria_regular', 'CLASSIFICACAO_TRIBUT_REGULAR_ID', 'classReg', 'texto', true],
	['aliquota_ibs_estadual_regular', 'ALIQUOTA_IBS_ESTADUAL_REGULAR', 'aIbsER', 'perc', true],
	['aliquota_ibs_municipal_regular', 'ALIQUOTA_IBS_MUNICIPAL_REGULAR', 'aIbsMR', 'perc', true],
	['aliquota_cbs_regular', 'ALIQUOTA_CBS_REGULAR', 'aCbsR', 'perc', true],
	['valor_ibs_estadual_regular', 'VALOR_IBS_ESTADUAL_REGULAR', 'vIbsER', 'valor', false],
	['valor_ibs_municipal_regular', 'VALOR_IBS_MUNICIPAL_REGULAR', 'vIbsMR', 'valor', false],
	['valor_cbs_regular', 'VALOR_CBS_REGULAR', 'vCbsR', 'valor', false],
];
const ROTULOS_IBS = {
	situacao_tributaria: 'CST', classificacao_tributaria: 'Classificação', aliquota_ibs_estadual: 'IBS UF %', aliquota_ibs_municipal: 'IBS Mun. %', aliquota_cbs: 'CBS %',
	reducao_ibs_estadual: 'Redução IBS UF %', reducao_ibs_municipal: 'Redução IBS Mun. %', reducao_cbs: 'Redução CBS %',
	diferimento_ibs_estadual: 'Diferimento IBS UF %', diferimento_ibs_municipal: 'Diferimento IBS Mun. %', diferimento_cbs: 'Diferimento CBS %',
	devolucao_ibs_estadual: 'Devolução IBS UF', devolucao_ibs_municipal: 'Devolução IBS Mun.', devolucao_cbs: 'Devolução CBS',
	situacao_tributaria_regular: 'CST regular', classificacao_tributaria_regular: 'Classificação regular', aliquota_ibs_estadual_regular: 'IBS UF regular %',
	aliquota_ibs_municipal_regular: 'IBS Mun. regular %', aliquota_cbs_regular: 'CBS regular %',
};
const ROTULOS_CALCULADOS = {
	base: 'Base de cálculo', aliquota_efetiva_ibs_estadual: 'IBS UF efetiva %', aliquota_efetiva_ibs_municipal: 'IBS Mun. efetiva %', aliquota_efetiva_cbs: 'CBS efetiva %',
	valor_ibs_estadual: 'Valor IBS UF', valor_ibs_municipal: 'Valor IBS Mun.', valor_cbs: 'Valor CBS', valor_diferimento_ibs_estadual: 'Diferido IBS UF',
	valor_diferimento_ibs_municipal: 'Diferido IBS Mun.', valor_diferimento_cbs: 'Diferido CBS', valor_ibs_estadual_regular: 'IBS UF regular',
	valor_ibs_municipal_regular: 'IBS Mun. regular', valor_cbs_regular: 'CBS regular',
};
/** Campos da tela de IBS/CBS: chave, rótulo, tipo (cst, texto, perc, sn, valor) e se o usuário altera (os demais são calculados). */
const CAMPOS_TELA_IBS = CAMPOS_IBS.map(([chave, , , tipo, editavel]) => ({ chave, rotulo: ROTULOS_IBS[chave] || ROTULOS_CALCULADOS[chave] || chave, tipo, editavel }));
const valorIbs = (tipo, v) => (tipo === 'perc' || tipo === 'valor' ? centavos(v) : tipo === 'sn' ? (txt(v) === 'S' ? 'S' : 'N') : txt(v));
const ibsDaLinha = (l) => Object.fromEntries(CAMPOS_IBS.map(([api, col, , tipo]) => [api, valorIbs(tipo, l[col])]));
const ibsDosValores = (v) => Object.fromEntries(CAMPOS_IBS.map(([api, , par, tipo]) => [api, valorIbs(tipo, v[par])]));

async function exigirTabelaIbsCbs(t) {
	if (!(await prenota.existeTabelaIbsCbs(t))) {
		throw invalido(['A tabela prenota_servico_ibscbs ainda não existe no banco. Execute o script PRENOTA_SERVICO_IBSCBS_07_10_2026.sql no banco principal.']);
	}
}

/** Pré-notas da ordem com o IBS/CBS gravado ou, sem registro, o calculado pela regra (getRegra do desktop). */
async function ibsDasPrenotas(t, codigo) {
	const pns = await consultar(t, `Select P.ID, P.LIG_ID_PROPRIETARIO, P.LIG_CODIGO_NF, P.TOTAL_SERVICO, P.ISSQN, P.ITEM_SERVICO, TRIM(F.RAZAO_SOCIAL) AS NOME
		From prenota_servico P Left Join ${PUB()}.cad_forn F On F.CODIGO = P.LIG_ID_PROPRIETARIO Where P.LIG_ID_ORDEM_ADM = :ordem Order by F.RAZAO_SOCIAL, P.ID`, { ordem: codigo });
	const itens = [];
	for (const p of pns) {
		const [g] = await consultar(t, 'Select * From prenota_servico_ibscbs Where PRENOTA_ID = :id Order by ID Limit 1', { id: int(p.ID) });
		let origem = 'gravado';
		let valores = g ? ibsDaLinha(g) : null;
		let regra = g ? int(g.REGRA_IBSCBS_ID) : 0;
		if (!g) {
			let v = null;
			try { v = await prenota.valoresIbsCbs(t, int(p.ID)); } catch (erro) { v = null; }
			origem = v ? 'regra' : 'sem_calculo';
			valores = v ? ibsDosValores(v) : null;
			regra = v ? int(v.regra) : 0;
		}
		itens.push({
			id: int(p.ID), prenota: int(p.ID), proprietario: int(p.LIG_ID_PROPRIETARIO), proprietario_nome: txt(p.NOME), nome: txt(p.NOME), nota: int(p.LIG_CODIGO_NF), editavel: int(p.LIG_CODIGO_NF) === 0,
			total_servico: centavos(p.TOTAL_SERVICO), issqn: centavos(p.ISSQN), item_servico: int(p.ITEM_SERVICO), origem, regra_ibscbs: regra || null,
			...(valores || {}),
		});
	}
	return itens;
}

/** Valores aceitos pelas colunas ENUM de CST (prenota_servico_ibscbs). */
async function cstsAceitos(t) {
	const linhas = await consultar(t, `Select COLUMN_NAME AS c, COLUMN_TYPE AS tipo From information_schema.COLUMNS Where TABLE_SCHEMA = :banco
		And TABLE_NAME = 'prenota_servico_ibscbs' And COLUMN_NAME IN ('SITUACAO_TRIBUTARIA_IBSCBS', 'SITUACAO_TRIBUTARIA_REGULAR_ID')`,
	{ banco: `${bancoEmpresa.prefixo()}_principal` });
	const enumDe = (c) => {
		const l = linhas.find((x) => x.c === c);
		return l ? [...String(l.tipo).matchAll(/'([^']*)'/g)].map((m) => m[1]) : [];
	};
	return { situacao: enumDe('SITUACAO_TRIBUTARIA_IBSCBS'), regular: enumDe('SITUACAO_TRIBUTARIA_REGULAR_ID') };
}

/** GET /ordem_repasse/:id/ibscbs: IBS/CBS de cada pré-nota (editável só sem NFS-e) e as listas de CST e classificação. */
async function lerIbsCbs(id, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	return emTransacao(opc, async (t) => {
		const [o] = await consultar(t, `Select O.ID_ORDEM, TRIM(O.DESCRICAO) AS DESCRICAO, COALESCE(O.SITUACAO, 'A') AS SITUACAO From ordens_contrato_adm O
			Where O.ID_ORDEM = :codigo ${filtroFilial}`, { codigo });
		if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${id} não encontrada.`);
		await exigirTabelaIbsCbs(t);
		const itens = await ibsDasPrenotas(t, codigo);
		const ctx = await regraIbsCbs.contexto(t);
		const aceitos = await cstsAceitos(t);
		return {
			ordem: { codigo: id, numero: codigo, descricao: txt(o.DESCRICAO), situacao: txt(o.SITUACAO) },
			situacao: txt(o.SITUACAO),
			itens, campos: CAMPOS_TELA_IBS, total: itens.length, pendentes: itens.filter((i) => i.editavel).length,
			aviso: itens.some((i) => i.editavel) ? '' : 'Esta ordem não tem pré-notas pendentes de NFS-e. Gere o faturamento da ordem ou verifique se as notas já foram geradas.',
			opcoes: {
				situacoes: ctx.listaSituacoes.map((s) => ({ cst: s.cst, descricao: s.descricao, regime: s.regime, permitido: aceitos.situacao.includes(s.cst),
					permitido_regular: aceitos.regular.includes(s.cst) })),
				classificacoes: ctx.listaClassificacoes.map((c) => ({ id: c.id, cst: c.cst, codigo: c.codigo, descricao: c.descricao, regular: c.regular, inicio: c.inicio, fim: c.fim })),
			},
		};
	});
}

/**
 * PUT /ordem_repasse/:id/ibscbs { itens: [{ prenota, ...campos }] }: grava o IBS/CBS informado nas pré-notas sem NFS-e (o que não vier
 * fica como está), recalcula a base (total do serviço − ISS, zero se o CST não tributa), as alíquotas efetivas e os valores; a regra
 * deixa de valer (REGRA_IBSCBS_ID nulo), como a tela do desktop. 422 com a lista dos problemas; pré-nota com NFS-e: 409.
 */
async function gravarIbsCbsManual(id, corpo = {}, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	const pedidos = Array.isArray(corpo.itens) ? corpo.itens : [];
	if (!pedidos.length) throw invalido(['Informe os itens (pré-notas) com o IBS/CBS.']);
	return emTransacao(opc, async (t) => {
		const o = await travar(t, codigo, filtroFilial);
		await exigirTabelaIbsCbs(t);
		const atuais = new Map((await ibsDasPrenotas(t, codigo)).map((i) => [i.prenota, i]));
		const situacao = o.SITUACAO;
		const aceitos = await cstsAceitos(t);
		const ctx = await regraIbsCbs.contexto(t);
		const regime = (cst) => (ctx.situacoes[cst] && ctx.situacoes[cst].regime) || 'TRIBUTACAO_PADRAO';
		const classificacoes = ctx.listaClassificacoes;
		const erros = [];
		const comNota = [];
		const gravar = [];
		for (const [i, pedido] of pedidos.entries()) {
			const idPn = int(pedido && (pedido.id !== undefined ? pedido.id : pedido.prenota));
			const atual = atuais.get(idPn);
			const rot = `Item ${i + 1}${idPn ? ` (pré-nota ${idPn})` : ''}`;
			if (!atual) { erros.push(`${rot}: a pré-nota não é desta ordem.`); continue; }
			if (!atual.editavel) { comNota.push(idPn); continue; }
			const novo = { ...atual };
			for (const [api, , , tipo, entrada] of CAMPOS_IBS) {
				if (!entrada || pedido[api] === undefined || pedido[api] === null) continue;
				if (tipo === 'perc') {
					const v = Number(String(pedido[api]).replace(',', '.'));
					if (!Number.isFinite(v) || v < 0 || v > 100) { erros.push(`${rot}: ${ROTULOS_IBS[api]} deve estar entre 0 e 100.`); continue; }
					novo[api] = centavos(v);
				} else if (tipo === 'sn') novo[api] = ['S', 'TRUE', '1'].includes(String(pedido[api]).toUpperCase()) || pedido[api] === true ? 'S' : 'N';
				else novo[api] = txt(pedido[api]);
			}
			if (!novo.situacao_tributaria) novo.situacao_tributaria = '000';
			if (!novo.situacao_tributaria_regular) novo.situacao_tributaria_regular = '000';
			if (!aceitos.situacao.includes(novo.situacao_tributaria)) erros.push(`${rot}: CST ${novo.situacao_tributaria} não é aceito.`);
			if (!aceitos.regular.includes(novo.situacao_tributaria_regular)) erros.push(`${rot}: CST regular ${novo.situacao_tributaria_regular} não é aceito.`);
			for (const [campo, cst] of [['classificacao_tributaria', novo.situacao_tributaria], ['classificacao_tributaria_regular', novo.situacao_tributaria_regular]]) {
				const cod = novo[campo];
				if (!cod) continue;
				if (!/^\d{6}$/.test(cod) || !classificacoes.some((c) => c.codigo === cod && c.cst === cst)) {
					erros.push(`${rot}: ${ROTULOS_IBS[campo]} ${cod} não existe para o CST ${cst}.`);
				}
			}
			gravar.push({ atual, novo });
		}
		if (erros.length) throw invalido(erros);
		if (comNota.length) throw emUso(`A NFS-e já foi gerada para a(s) pré-nota(s) ${comNota.join(', ')}: o IBS/CBS não pode mais ser alterado.`, { prenotas: comNota });

		const antes = {};
		const depois = {};
		for (const { atual, novo } of gravar) {
			const regra = regraIbsCbsDigitada(novo, regime(novo.situacao_tributaria));
			const r = prenota.valoresCalculadosIbsCbs(D(atual.total_servico).minus(D(atual.issqn)), regra);
			const v2 = (x) => D(x).toFixed(2);
			const valores = {
				...r, prenota: atual.prenota, regra: null, situacao: novo.situacao_tributaria, classificacao: novo.classificacao_tributaria || '',
				aIbsE: v2(regra.aliquotaIbsEstadual), aIbsM: v2(regra.aliquotaIbsMunicipal), aCbs: v2(regra.aliquotaCbs),
				rIbsE: v2(regra.reducaoAliquotaIbsEstadual), rIbsM: v2(regra.reducaoAliquotaIbsMunicipal), rCbs: v2(regra.reducaoAliquotaCbs),
				dIbsE: v2(regra.diferimentoIbsEstadual), dIbsM: v2(regra.diferimentoIbsMunicipal), dCbs: v2(regra.diferimentoCbs),
				devIbsE: novo.devolucao_ibs_estadual, devIbsM: novo.devolucao_ibs_municipal, devCbs: novo.devolucao_cbs,
				sitReg: novo.situacao_tributaria_regular, classReg: novo.classificacao_tributaria_regular || '',
				aIbsER: v2(regra.aliquotaIbsEstadualRegular), aIbsMR: v2(regra.aliquotaIbsMunicipalRegular), aCbsR: v2(regra.aliquotaCbsRegular),
			};
			const [ja] = await consultar(t, 'Select ID From prenota_servico_ibscbs Where PRENOTA_ID = :prenota Order by ID Limit 1', valores);
			if (ja) await executar(t, `Update prenota_servico_ibscbs Set ${prenota.SET_IBSCBS} Where ID = :idIbs`, { ...valores, idIbs: int(ja.ID) });
			else await executar(t, `Insert into prenota_servico_ibscbs Set PRENOTA_ID = :prenota, ${prenota.SET_IBSCBS}`, valores);
			const resumo = (x) => `CST ${x.situacao_tributaria}${x.classificacao_tributaria ? `/${x.classificacao_tributaria}` : ''}, IBS UF ${fmt(x.aliquota_ibs_estadual)}%, `
				+ `IBS Mun. ${fmt(x.aliquota_ibs_municipal)}%, CBS ${fmt(x.aliquota_cbs)}%, base ${fmt(x.base)}, IBS ${fmt(num(x.valor_ibs_estadual) + num(x.valor_ibs_municipal))}, CBS ${fmt(x.valor_cbs)}`;
			const chave = `prenota_${atual.prenota}`;
			antes[chave] = atual.origem === 'gravado' ? resumo(atual) : '';
			depois[chave] = resumo(ibsDosValores(valores));
		}
		const rotulos = Object.fromEntries(gravar.map(({ atual }) => [`prenota_${atual.prenota}`, `IBS/CBS da pré-nota ${atual.prenota} (${atual.nome || atual.proprietario})`]));
		return {
			codigo: id, numero: codigo, descricao: o.DESCRICAO, situacao, avisos: [], itens: (await ibsDasPrenotas(t, codigo)).filter((i) => gravar.some((g) => g.atual.prenota === i.prenota)),
			antes, depois, rotulos, campos: CAMPOS_TELA_IBS,
			logs: [['5', `IMOBILIARIA - IBS/CBS ALTERADO NAS PRE-NOTAS DA ORDEM REPASSE NR: ${codigo}, QTDE DE PRE-NOTAS: ${gravar.length}`]],
			message: `IBS/CBS aplicado em ${gravar.length} pré-nota(s) da ordem.`,
		};
	});
}

/**
 * Regra de IBS/CBS montada com os valores digitados na tela de alteração (formato de services/fiscal/tributacao/regras/ibscbs.js,
 * usado pelo cálculo calculo/ibscbs.js): alíquotas, reduções e diferimentos em número, devolução 'S'/'N'. Pura.
 */
function regraIbsCbsDigitada(novo, regimeTributacao) {
	const n = (v) => D(v).toNumber();
	return {
		regimeTributacao,
		aliquotaIbsEstadual: n(novo.aliquota_ibs_estadual), aliquotaIbsMunicipal: n(novo.aliquota_ibs_municipal), aliquotaCbs: n(novo.aliquota_cbs),
		reducaoAliquotaIbsEstadual: n(novo.reducao_ibs_estadual), reducaoAliquotaIbsMunicipal: n(novo.reducao_ibs_municipal), reducaoAliquotaCbs: n(novo.reducao_cbs),
		diferimentoIbsEstadual: n(novo.diferimento_ibs_estadual), diferimentoIbsMunicipal: n(novo.diferimento_ibs_municipal), diferimentoCbs: n(novo.diferimento_cbs),
		devolucaoIbsEstadual: novo.devolucao_ibs_estadual === 'S' ? 'S' : 'N', devolucaoIbsMunicipal: novo.devolucao_ibs_municipal === 'S' ? 'S' : 'N',
		devolucaoCbs: novo.devolucao_cbs === 'S' ? 'S' : 'N',
		aliquotaIbsEstadualRegular: n(novo.aliquota_ibs_estadual_regular), aliquotaIbsMunicipalRegular: n(novo.aliquota_ibs_municipal_regular),
		aliquotaCbsRegular: n(novo.aliquota_cbs_regular),
	};
}

// ------------------------------------------------------------------ NFS-e

const r2 = (v) => centavos(v).toFixed(2);

/** Caixa aberto do usuário (CAD.CaixaAberto do desktop), ou 0. */
async function caixaAberto(t, usuario) {
	const [c] = await consultar(t, `Select CODIGO From ${FIN()}.mov_caixa Where COD_VEND = :usuario And STATUS = 'A' Order by CODIGO Desc Limit 1`, { usuario });
	return c ? int(c.CODIGO) : 0;
}

/** GerarNFSe_Imobiliaria: grava a nota de uma pré-nota com o número informado; devolve o código da nota (cad_nf). */
async function gravarNota(t, pn, { numero, usuario, caixa, reterPisCofins, totalizaCsll }) {
	const [cli] = await consultar(t, `Select FIS_JUR, CONTRIB, CONSUMIDOR_FINAL, ESTADO, SUFRAMA, ATIV_EMPR, COD_CIDADE_IBGE From ${PUB()}.cad_clie Where CODIGO = :cliente`,
		{ cliente: int(pn.LIG_ID_CLIENTE) });
	if (!cli) return 0;
	const [serie] = await consultar(t, 'Select DADOS_ADICIONAIS1, DADOS_ADICIONAIS2, DADOS_ADICIONAIS3, DADOS_ADICIONAIS4, DADOS_ADICIONAIS5 From series Where CODIGO = :serie',
		{ serie: int(pn.SERIE) });
	const dados = (i) => txt(serie && serie[`DADOS_ADICIONAIS${i}`]);
	const hoje = hojeLocal();
	const total = num(pn.TOTAL_SERVICO);
	const totalNf = reterPisCofins === 'S' ? total - num(pn.VALOR_PIS) - num(pn.VALOR_COFINS) - num(pn.VALOR_CSLL) - num(pn.VALOR_IRRF) : total;
	const consumo = txt(cli.CONSUMIDOR_FINAL) === 'N' ? 'N' : 'S';
	const nota = await inserir(t, `Insert Into cad_nf (FILIAL, SERIE, NUMERO_NF, SIGNATURE_VALUE_NFE, X509_CERTIFICATE_NFE, TRANSACAO, ECF, CLI_FOR, PARA_CONSUMO,
			CODIGO_CLI_FOR, PEDIDO, CFOP, FORMA_PAGAMENTO, VEND1, DEPART, BASE_ISSQN, ISSQN, ISSQN_RETIDO, RESP_RETENCAO_ISS, SITUACAO_ISS_LONDRINA, IRRF,
			CSLL_DEST, COFINS_DEST, PIS_DEST, ADIC_FINANCEIRO, TOTAL_NF, TOTAL_SERVICOS, NUMERO, QUANTIDADE, ESPECIE, PESO_BRUTO, PESO_LIQUIDO,
			DADOS1, DADOS2, DADOS3, DADOS4, DADOS5, DATA_EMISSAO, HORA_SAIDA_ENTRADA, DATA_SAIDA_ENTRADA, COMPETENCIA, QTDE_PARCELAS, DIAS_PRIMEIRA,
			INTERVALO_PARCELAS, PRAZO_MEDIO, TABELA, CANCELADA, OBSERVACOES, CENTRO_CUSTO, ERRO_GRAV, COD_CAIXA, SIT_SEPAR, ID_INTERNA, NOME_CLIENTE_ENTREGA,
			DATA_CADASTRO, ITEM_SERVICO, TRIBUTACAO_MUNICIPIO_ID, ITEM_SERVICO_NBS)
		Values (:filial, :serie, :numero, '', '', :transacao, 'N', 'C', :consumo, :cliente, 0, :cfop, 0, :usuario, 0, :baseIss, :iss, :issRetido, :resp, :sitIss, :irrf,
			:csll, :cofins, :pis, 0, :totalNf, :total, '', 0, '', 0, 0, :d1, :d2, :d3, :d4, :d5, :hoje, :hora, :hoje, :competencia, 1, 10, 30, 0, 'P', 'N', :obs,
			:plano, 'N', :caixa, 'N', '', '', NOW(), :item, :tributacao, :nbs)`, {
		filial: int(pn.LIG_ID_FILIAL), serie: int(pn.SERIE), numero, transacao: int(pn.TRANSACAO), consumo, cliente: int(pn.LIG_ID_CLIENTE), cfop: txt(pn.CFOP),
		usuario, baseIss: r2(pn.BASE_ISSQN), iss: r2(pn.ISSQN), issRetido: r2(pn.ISSQN_RETIDO), resp: pn.RESP_RETENCAO_ISS === null ? null : txt(pn.RESP_RETENCAO_ISS),
		sitIss: pn.SITUACAO_ISS_LONDRINA === null ? null : txt(pn.SITUACAO_ISS_LONDRINA), irrf: r2(pn.VALOR_IRRF), csll: r2(pn.VALOR_CSLL), cofins: r2(pn.VALOR_COFINS),
		pis: r2(pn.VALOR_PIS), totalNf: r2(totalNf), total: r2(total), d1: dados(1), d2: dados(2), d3: dados(3), d4: dados(4), d5: dados(5), hoje, hora: horaLocal(),
		competencia: `${hoje.slice(5, 7)}/${hoje.slice(0, 4)}`, obs: pn.HISTORICO === null ? '' : String(pn.HISTORICO), plano: int(pn.LIG_ID_PLANOFINANCEIRO), caixa,
		item: int(pn.ITEM_SERVICO), tributacao: int(pn.TRIBUTACAO_MUNICIPIO_ID) || null, nbs: int(pn.ITEM_SERVICO_NBS) || null,
	});
	const servico = await inserir(t, `Insert Into mvto_servicos (CHAVE_MVTO, ITEM, SERVICO, QUANTIDADE, VALOR_UNITARIO, VALOR_DESCONTO, TOTAL, CFOP, REGRA_ISS, ALIQ_ISS,
			RETER_ISS, REGRA_COFINS, ALIQ_COFINS, ALIQ_PIS, ALIQ_CSLL, JUST_COFINS, JUST_PISPASEP, JUST_CSLL, DATA_MVTO, PRECO_TABELA, CUSTO_MEDIO, ULT_CUSTO,
			VEIO_PED, CANCELADA, CST_COFINS, CST_PIS, RETER_PIS_COFINS, TOTALIZA_EM_CSLL)
		Values (:nota, 1, :servico, 1, :total, 0, :total, :cfop, :regraIss, :aliqIss, :reterIss, :regraCofins, :aliqCofins, :aliqPis, :aliqCsll, :justCofins,
			:justPis, :justCsll, :hoje, 0, 0, 0, 'N', 'N', :cstCofins, :cstPis, :reter, :totaliza)`, {
		nota, servico: int(pn.LIG_ID_SERVICO), total: r2(total), cfop: txt(pn.CFOP), regraIss: int(pn.REGRA_ISS), aliqIss: r2(pn.ALIQ_ISS), reterIss: txt(pn.RETER_ISS) === 'S' ? 'S' : 'N',
		regraCofins: int(pn.REGRA_COFINS), aliqCofins: r2(pn.ALIQ_COFINS), aliqPis: r2(pn.ALIQ_PIS), aliqCsll: r2(pn.ALIQ_CSLL), justCofins: txt(pn.JUST_COFINS),
		justPis: txt(pn.JUST_PISPASEP), justCsll: txt(pn.JUST_CSLL), hoje, cstCofins: txt(pn.CST_COFINS), cstPis: txt(pn.CST_PIS), reter: reterPisCofins, totaliza: totalizaCsll,
	});
	await executar(t, `Insert Into mvto_tributos (CHAVE_MVTO, PROD_SERV, ITEM, ENT_SAI, PRODUTO, BASE_IPI, BASE_ICMS, BASE_SUBST, BASE_SUBTR, BASE_PIS, BASE_COFINS,
			BASE_ISS, BASE_CSLL, BASE_II, BASE_FCP, VALOR_IPI, VALOR_ICMS, VALOR_REC_ICMS, VALOR_DIFER, VALOR_SUBST, VALOR_MVA, VALOR_SUBTR, VALOR_PIS, VALOR_COFINS,
			VALOR_ISS, VALOR_CSLL, VALOR_II, VALOR_FCP, ALIQ_CREDICMS, VALOR_CREDICMS)
		Values (:nota, 'S', 1, 'S', :servico, 0, 0, 0, 0, :basePis, :baseCofins, :baseIss, :baseCsll, 0, 0, 0, 0, 0, 0, 0, 0, 0, :pis, :cofins, :issRetido, :csll, 0, 0, 0, 0)`, {
		nota, servico: int(pn.LIG_ID_SERVICO), basePis: r2(pn.BASE_PIS), baseCofins: r2(pn.BASE_COFINS), baseIss: r2(pn.BASE_ISSQN), baseCsll: r2(pn.BASE_CSLL),
		pis: r2(pn.VALOR_PIS), cofins: r2(pn.VALOR_COFINS), issRetido: r2(pn.ISSQN_RETIDO), csll: r2(pn.VALOR_CSLL),
	});
	// IBS/CBS do item: o da pré-nota (calculado no faturamento ou alterado pelo usuário); sem registro, o calculado pela regra
	if (await existeTabela(t, 'mvto_servico_ibscbs')) {
		const colunas = CAMPOS_IBS.map(([, col]) => col).concat(['REGRA_IBSCBS_ID']);
		const copiados = (await prenota.existeTabelaIbsCbs(t))
			? await executar(t, `Insert Into mvto_servico_ibscbs (MOVIMENTO_SERVICO_ID, ${colunas.join(', ')}, VALOR_DEVOLUCAO_IBS_ESTADUAL, VALOR_DEVOLUCAO_IBS_MUNICIPAL,
					VALOR_DEVOLUCAO_CBS)
				Select :servico, ${colunas.join(', ')}, 0, 0, 0 From prenota_servico_ibscbs Where PRENOTA_ID = :prenota Order by ID Limit 1`, { servico, prenota: int(pn.ID) })
			: 0;
		if (!copiados) {
			const v = await prenota.valoresIbsCbs(t, int(pn.ID));
			if (v) await executar(t, `Insert Into mvto_servico_ibscbs Set MOVIMENTO_SERVICO_ID = :servico, ${prenota.SET_IBSCBS}`, { ...v, servico });
		}
	}
	await executar(t, `Insert Into vend_nf (COD_NF, VENDEDOR, SEQ, BASE_PROD, COMIS_PROD, BASE_SERV, COMIS_SERV, COMISSIONADO)
		Values (:nota, :usuario, 1, 0, 0, 0, 0, 'N')`, { nota, usuario });
	return nota;
}

/**
 * POST /ordem_repasse/:id/nfse { proprietarios?, filial_nf?, transacao?, serie?, numero_nf? }: gera a NFS-e de cada pré-nota sem nota da
 * ordem faturada (ou só dos proprietários informados), com a transação e a série da pré-nota (a série pode ser trocada por outra da
 * mesma transação). Número: o próximo da série (travada), ou `numero_nf` na série de número digitado (NUM_AUTO 2 ou 3); número já
 * usado na série: 409. Não transmite: a nota fica "não transmitida" para o gerenciador de faturamentos.
 */
async function gerarNfse(req, id, corpo = {}, filtroFilial = '', opc = {}) {
	const codigo = ordens.codigoReal(id);
	const usuario = int(req && req.userId);
	const filtroProps = listaInt(corpo.proprietarios !== undefined ? corpo.proprietarios : corpo.proprietario);
	return emTransacao(opc, async (t) => {
		const o = await travar(t, codigo, filtroFilial);
		exigirFaturada(o);
		const antes = await estado(t, codigo);
		let pns = await consultar(t, `Select S.*, TRIM(F.RAZAO_SOCIAL) AS N_NOME From prenota_servico S Left Join ${PUB()}.cad_forn F On F.CODIGO = S.LIG_ID_PROPRIETARIO
			Where S.LIG_ID_ORDEM_ADM = :ordem And S.LIG_CODIGO_NF = 0 Order by S.ID`, { ordem: codigo });
		if (filtroProps.length) {
			const fora = filtroProps.filter((p) => !pns.some((x) => int(x.LIG_ID_PROPRIETARIO) === p));
			if (fora.length) throw invalido([`Proprietário(s) ${fora.join(', ')} sem pré-nota pendente de NFS-e nesta ordem.`]);
			pns = pns.filter((x) => filtroProps.includes(int(x.LIG_ID_PROPRIETARIO)));
		}
		if (!pns.length) throw emUso('As Notas Fiscais desta Ordem já foram geradas!');

		// Dados da nota: os da pré-nota; empresa e transação não mudam aqui (recalcule a pré-nota), a série pode
		const erros = [];
		const filialPedida = int(corpo.filial_nf);
		const transacaoPedida = int(corpo.transacao);
		for (const p of pns) {
			if (filialPedida && filialPedida !== int(p.LIG_ID_FILIAL)) erros.push(`A pré-nota ${int(p.ID)} é da empresa ${int(p.LIG_ID_FILIAL)}, não da ${filialPedida}.`);
			if (transacaoPedida && transacaoPedida !== int(p.TRANSACAO)) erros.push(`A pré-nota ${int(p.ID)} é da transação ${int(p.TRANSACAO)}, não da ${transacaoPedida}.`);
		}
		if (erros.length) throw invalido([...new Set(erros), 'A NFS-e sai com a empresa e a transação da pré-nota: para mudar, refaça o faturamento ou recalcule a pré-nota.']);
		const seriePedida = int(corpo.serie);
		if (seriePedida) {
			for (const g of [...new Set(pns.map((p) => `${int(p.LIG_ID_FILIAL)}|${int(p.TRANSACAO)}`))]) {
				const [filial, transacao] = g.split('|').map(Number);
				const [tr] = await consultar(t, 'Select SERIE1, SERIE2, SERIE3, SERIE4, SERIE5 From transacoes Where CODIGO = :transacao And FILIAL = :filial', { transacao, filial });
				const series = tr ? await seriesDaTransacao(t, filial, tr) : [];
				if (!series.some((s) => s.codigo === seriePedida)) erros.push(`A série ${seriePedida} não é uma das séries da transação ${transacao} da empresa ${filial}.`);
			}
			if (erros.length) throw invalido(erros);
			for (const p of pns) p.SERIE = seriePedida;
		}
		const codigosSerie = [...new Set(pns.map((p) => int(p.SERIE)))];
		if (codigosSerie.some((s) => s <= 0)) throw invalido(['Há pré-nota sem série: refaça o faturamento com os dados da nota.']);
		const numeroPedido = int(corpo.numero_nf);
		if (numeroPedido && codigosSerie.length > 1) throw invalido(['As pré-notas usam séries diferentes: gere as notas sem informar o número.']);

		// Numeração: série travada; números consecutivos a partir do próximo (ou do informado)
		const numeracao = new Map();
		for (const s of codigosSerie) {
			const [sr] = await consultar(t, 'Select CODIGO, FILIAL, TRIM(NOME) AS NOME, COALESCE(NUM_AUTO, \'0\') AS NUM_AUTO, COALESCE(ULT_NF, 0) AS ULT_NF From series Where CODIGO = :s FOR UPDATE', { s });
			if (!sr) { erros.push(`A série ${s} não existe.`); continue; }
			const numAuto = txt(sr.NUM_AUTO) || '0';
			const qtd = pns.filter((p) => int(p.SERIE) === s).length;
			let inicio = int(sr.ULT_NF) + 1;
			if (numeroPedido) {
				if (numAuto === '2' || numAuto === '3') inicio = numeroPedido;
				else if (numeroPedido !== inicio) erros.push(`A série ${txt(sr.NOME)} numera as notas automaticamente: o próximo número é ${inicio}.`);
			} else if (numAuto === '3') erros.push(`A série ${txt(sr.NOME)} tem o número digitado: informe o número da nota (numero_nf).`);
			const numeros = Array.from({ length: qtd }, (_, i) => inicio + i);
			const repetidos = (await consultar(t, 'Select NUMERO_NF From cad_nf Where SERIE = :s And FILIAL = :filial And NUMERO_NF IN (:numeros)',
				{ s, filial: int(sr.FILIAL), numeros })).map((x) => int(x.NUMERO_NF));
			if (repetidos.length) {
				throw emUso(`Já existe um faturamento na série ${txt(sr.NOME)} com o(s) número(s) ${repetidos.join(', ')}. Confira a numeração da série antes de gerar as notas.`,
					{ numeros_repetidos: repetidos });
			}
			numeracao.set(s, { proximo: inicio, numAuto, nome: txt(sr.NOME), ultimo: int(sr.ULT_NF) });
		}
		if (erros.length) throw invalido(erros);

		const caixa = await caixaAberto(t, usuario);
		const avisos = [];
		const geradas = [];
		const regras = new Map();
		for (const p of pns) {
			const regraCofins = int(p.REGRA_COFINS);
			if (!regras.has(regraCofins)) {
				const [rc] = await consultar(t, `Select RETER_VALOR, TOTALIZA_EM_CSLL From ${PUB()}.regras_cofins Where CODIGO = :c`, { c: regraCofins });
				regras.set(regraCofins, { reter: rc && txt(rc.RETER_VALOR) === 'S' ? 'S' : 'N', totaliza: rc && txt(rc.TOTALIZA_EM_CSLL) === 'S' ? 'S' : 'N' });
			}
			const rc = regras.get(regraCofins);
			const reterPisCofins = ['S', 'N'].includes(txt(p.RETER_PIS_COFINS)) ? txt(p.RETER_PIS_COFINS) : rc.reter;
			const s = numeracao.get(int(p.SERIE));
			const numero = s.proximo;
			if (seriePedida) await executar(t, 'Update prenota_servico Set SERIE = :serie Where ID = :id', { serie: seriePedida, id: int(p.ID) });
			const nota = await gravarNota(t, p, { numero, usuario, caixa, reterPisCofins, totalizaCsll: rc.totaliza });
			if (!nota) {
				avisos.push(`A nota do proprietário ${int(p.LIG_ID_PROPRIETARIO)} - ${txt(p.N_NOME)} não foi gerada: o cliente ${int(p.LIG_ID_CLIENTE)} da pré-nota não existe.`);
				continue;
			}
			s.proximo += 1;
			await executar(t, 'Update prenota_servico Set LIG_CODIGO_NF = :nota Where ID = :id', { nota, id: int(p.ID) });
			geradas.push({ prenota: int(p.ID), proprietario: int(p.LIG_ID_PROPRIETARIO), nome: txt(p.N_NOME), nota, numero, serie: int(p.SERIE), serie_nome: s.nome,
				valor: centavos(p.TOTAL_SERVICO) });
		}
		for (const [codigoSerie, s] of numeracao) {
			const ultimo = s.proximo - 1;
			if (s.numAuto !== '3' && ultimo > s.ultimo) {
				await executar(t, 'Update series Set ULT_NF = :ultimo Where NUM_AUTO <> \'3\' And CODIGO = :serie', { ultimo, serie: codigoSerie });
			}
		}
		const depois = await estado(t, codigo);
		const logs = geradas.length
			? [['5', `IMOBILIARIA - GERAÇÃO DA NOTA FISCAL DE SERVIÇO DA ORDEM REPASSE NR: ${codigo}, QTDE DE NF: ${geradas.length} NOTAS (Emissão pela consulta repasse)`]]
			: [];
		return {
			codigo: id, numero: codigo, descricao: o.DESCRICAO, situacao: await situacaoAtual(t, codigo), notas: geradas, antes, depois, avisos, logs,
			message: geradas.length
				? `Operação realizada com sucesso! ${geradas.length} nota(s) fiscal(is) de serviço gerada(s) (${geradas.map((g) => g.numero).join(', ')}). Transmita pelo gerenciador de faturamentos.`
				: 'Nenhuma nota foi gerada.',
		};
	});
}

module.exports = {
	TIPOS_ESTORNO, ESTORNOS, ROTULOS_ESTADO, opcoesFaturar, faturar, estornar, estornaveis, estornarIndividual, recalcularPrenota, recalcularTotal,
	corrigirLigacao, lerIbsCbs, gravarIbsCbsManual, gerarNfse, estado, apagarNotas, regraIbsCbsDigitada, seriesDaTransacao, caixaAberto,
};
