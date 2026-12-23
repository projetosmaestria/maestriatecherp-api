const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const parametrosCliente = require('../../utils/parametros_cliente');
const auditoria = require('../../utils/auditoria');
const roteiroServico = require('./roteiro');
const caracteristicasServico = require('./caracteristicas_producao');

/*
 * Ponto único de criação e alteração da ordem de produção (OP), nos moldes do cadastro de produção do SAX desktop
 * (Forms And Units/PCP/CadProducao.pas, TCad_Producao). Quem usa:
 *   - a tela PPCP > Ordens de produção > Nova ordem / Editar / Duplicar (POST e PUT /ordens_producao);
 *   - o Gerador de OPs (POST /prod_engenharia/gerar_op), que monta uma entrada por produto marcado na árvore do pedido;
 *   - a "nova OP com o saldo" do encerramento (POST /ordens_producao/:id/saldo).
 *
 * Fluxo: montar(entrada, ctx) lê o que precisa do banco e valida tudo de uma vez (validar() é pura e testada em
 * test/ppcp/ordem_producao.test.js), devolvendo o plano ou ErroOrdem (422 com a lista dos problemas, 409 com o que a
 * alteração não pode mudar, 403 para o responsável sem 400.12, 404 para a OP que o usuário não vê). criar/alterar
 * gravam o plano na transação de quem chama; a auditoria (utils/auditoria.js, tabela producoes) é registrada depois do
 * commit por auditar(). Criar ou alterar a OP NÃO mexe no estoque (o empenho é só o plano): o estoque é movimentado
 * no separar/encerrar/estornar, pela rotina única services/estoque/movimento.js.
 *
 * Tabelas: producoes, ajuste_empenho (componentes, ITEM 1..n), operacao_producao (cópia das etapas do roteiro, com
 * OPERACAO = roteiro, CODIGO_OP = etapa e a programação), apontamento (uma linha por operação, PRIORIDADE = ordem,
 * OPERACAO = etapa, COD_BARRAS do desktop) e ped_prod (ITEM = pro_orca.SEQUENCIA, como o desktop, com ambiente e contato
 * do item) e carac_prod (características, por services/ppcp/caracteristicas_producao.js: na OP nova, as do produto; na
 * alteração, só mudam quando a tela as envia). As imagens (fotos_producao) gravam na hora, por imagens_producao.js.
 *
 * Diferenças do desktop (defeitos não repetidos): componentes escalados pela quantidade sem truncar; previsão = início
 * + soma de (tempo previsto + setup) das etapas, nunca a partir de 30/12/1899; código da OP pelo insertId (o desktop
 * relê por produto + início); tudo numa transação; SQL com parâmetros; recurso/célula sem etapa ficam 0 (sem vínculo,
 * nunca o 1 que o gerador gravava); a alteração atualiza as operações no lugar (não recria o apontamento); custo do
 * componente só leitura (custo médio atual, vezes o índice quando o produto é indexado, como o desktop).
 */

class ErroOrdem extends Error {
	constructor(status, mensagem, problemas = []) {
		super(mensagem);
		this.status = status;
		this.problemas = problemas;
	}
}

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction = null) =>
	dbProducao.query(sql, { replacements, type: QueryTypes.SELECT, ...(transaction ? { transaction } : {}) });
const executar = (sql, replacements = {}, transaction = null) =>
	dbProducao.query(sql, { replacements, ...(transaction ? { transaction } : {}) });

// Pedido de venda/contrato (cad_orca.TIPO <> 3) e ordem de serviço (TIPO = 3) aceitos na OP, como o desktop
const SITUACOES_PEDIDO = ['BM', 'AI', 'AP', 'FI', 'FP'];
const SITUACOES_OS = ['EA'];
const NOMES_SITUACAO_PEDIDO = { BM: 'baixa manual', AI: 'aprovado integral', AP: 'aprovado parcial', FI: 'faturado', FP: 'faturado parcial', EA: 'em andamento', RE: 'reprovado', CA: 'cancelado' };
const situacaoAceita = (tipo, situacao) => (String(tipo) === '3' ? SITUACOES_OS : SITUACOES_PEDIDO).includes(String(situacao || '').trim());

// ---------------------------------------------------------------- funções puras (testadas sem banco)

const inteiro = (v) => {
	const n = Number(helper.verificarDecodificarPk(v));
	return Number.isInteger(n) && n > 0 ? n : 0;
};
/** Número digitado ("2,5", "1.234,5", 2.5); vazio ou inválido = NaN. */
function numero(v) {
	if (typeof v === 'number') return v;
	let t = String(v ?? '').trim();
	if (!t) return NaN;
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
const arred = (v, casas = 7) => Math.round(Number(v) * 10 ** casas) / 10 ** casas;
function casasDecimais(v) {
	const t = String(arred(v));
	return t.includes('.') ? t.split('.')[1].length : 0;
}
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : v === null || v === undefined ? '' : String(v)).trim();

/** "1:30" -> "01:30:00"; "45" (minutos) -> "00:45:00"; vazio -> "00:00:00"; inválido -> null (máx. 838 h, limite do TIME). */
function normalizarTempo(valor) {
	const t = String(valor ?? '').trim();
	if (!t) return '00:00:00';
	let h; let m; let s = 0;
	if (/^\d+$/.test(t)) { h = Math.floor(Number(t) / 60); m = Number(t) % 60; }
	else {
		const p = /^(\d{1,4}):([0-5]?\d)(?::([0-5]?\d))?$/.exec(t);
		if (!p) return null;
		[h, m, s] = [Number(p[1]), Number(p[2]), Number(p[3] || 0)];
	}
	if (h > 838) return null;
	const d = (n) => String(n).padStart(2, '0');
	return `${d(h)}:${d(m)}:${d(s)}`;
}

/** Data e hora local ("2026-11-05T08:30", "2026-11-05 08:30:00", Date) em Date; inválida ou antes de 1900 = null. */
function lerDataHora(v) {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(v || '').trim());
	if (!m || Number(m[1]) < 1900) return null;
	const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
	return Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 ? null : d;
}
function formatarDataHora(d) {
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * Programação das operações (único cálculo, usado pela tela, pelo gerador e pelo saldo): cada etapa começa quando a
 * anterior termina e dura o tempo previsto mais o setup (o tempo da etapa não é multiplicado pela quantidade, como no
 * desktop). Uma etapa com data de início e/ou fim informadas (gerador, ou operação já apontada na alteração) usa as
 * datas dela e a seguinte parte do fim dela. Devolve as datas de cada etapa e a previsão de término (fim da última;
 * sem etapas, o próprio início).
 */
function calcularDatas(inicio, etapas = []) {
	const base = lerDataHora(inicio) || new Date();
	let cursor = new Date(base);
	const lista = etapas.map((e) => {
		const duracao = (roteiroServico.segundos(normalizarTempo(e.tempo) || '') + roteiroServico.segundos(normalizarTempo(e.setup) || '')) * 1000;
		const ini = lerDataHora(e.data_inicio) || new Date(cursor);
		const fim = lerDataHora(e.data_fim) || new Date(ini.getTime() + duracao);
		cursor = fim < ini ? new Date(ini) : new Date(fim);
		return { inicio: formatarDataHora(ini), fim: formatarDataHora(fim < ini ? ini : fim) };
	});
	return { etapas: lista, previsao: formatarDataHora(cursor), inicio: formatarDataHora(base) };
}

/** Componentes da estrutura (com_prod, 1º nível) para a quantidade da OP, sem truncar (o desktop usava a parte inteira). */
const escalarEstrutura = (estrutura, quantidade) => estrutura.map((c) => ({ produto: Number(c.subproduto), quantidade: arred(Number(c.quantidade) * Number(quantidade)) }));

/** Código da produção digitado: só números, até 7 dígitos, completado com zeros à esquerda; vazio/zeros = automático (''). Inválido = null. */
function normalizarCodigoProducao(v) {
	const t = String(v ?? '').trim();
	if (!t || /^0+$/.test(t)) return '';
	if (!/^\d{1,7}$/.test(t)) return null;
	return t.padStart(7, '0');
}

/** Entrada da tela/gerador no formato interno (códigos decodificados, números lidos). Campo ausente = undefined (padrão). */
function normalizarEntrada(b = {}) {
	const opt = (v, f) => (v === undefined || v === null ? undefined : f(v));
	return {
		produto: opt(b.produto, inteiro),
		quantidade: opt(b.quantidade, numero),
		filial: opt(b.filial, inteiro),
		roteiro_id: opt(b.roteiro_id, inteiro),
		cod_producao: opt(b.cod_producao, (v) => String(v)),
		inicio: b.inicio,
		previsao: b.previsao === '' ? undefined : b.previsao,
		setor_acabado: opt(b.setor_acabado, (v) => Number(v) || 0),
		responsavel: opt(b.responsavel, inteiro),
		lote: opt(b.lote, (v) => String(v)),
		observacoes: opt(b.observacoes, (v) => String(v)),
		urgente: opt(b.urgente, (v) => (v === true || String(v).toUpperCase() === 'S' ? 'S' : 'N')),
		referencia: opt(b.referencia, (v) => Number(v) || 0),
		componentes: Array.isArray(b.componentes) ? b.componentes.map((c) => ({
			produto: inteiro(c.produto), quantidade: numero(c.quantidade), setor: Number(c.setor) || 0,
		})) : undefined,
		operacoes: Array.isArray(b.operacoes) ? b.operacoes.map((o) => ({
			id: inteiro(o.id) || 0, etapa: inteiro(o.etapa), tempo: o.tempo, setup: o.setup,
			recurso: o.recurso === undefined ? undefined : Number(o.recurso) || 0,
			celula: o.celula === undefined ? undefined : Number(o.celula) || 0,
			ferramenta: o.ferramenta === undefined ? undefined : Number(o.ferramenta) || 0,
			ferramenta_tipo: o.ferramenta_tipo === 'C' ? 'C' : 'F',
			data_inicio: o.data_inicio || undefined, data_fim: o.data_fim || undefined,
		})) : undefined,
		caracteristicas: Array.isArray(b.caracteristicas) ? b.caracteristicas.map((c) => ({ caracteristica: inteiro(c.caracteristica), valor: c.valor })) : undefined,
		pedidos: Array.isArray(b.pedidos) ? b.pedidos.map((p) => ({
			pedido: inteiro(p.pedido), item: p.item === null || p.item === undefined || p.item === '' ? null : Number(p.item) || 0,
			quantidade: p.quantidade === null || p.quantidade === undefined || p.quantidade === '' ? null : numero(p.quantidade),
		})) : undefined,
	};
}

const fmtQtd = (v) => Number(arred(v, 7)).toLocaleString('pt-BR', { maximumFractionDigits: 7 });

/**
 * Validação de tudo o que o desktop confere ao gravar (Gravar de CadProducao.pas) e das regras do SAX Web, com os
 * problemas listados juntos. e: entrada normalizada; d: dados lidos por carregar(); opcoes: { origem, edicao }.
 * Devolve { plano, problemas: [texto], conflitos: [texto], semPermissaoResponsavel: bool }.
 */
function validar(e, d, { origem = 'tela', edicao = false } = {}) {
	const problemas = [];
	const conflitos = [];
	const p = (m) => problemas.push(m);
	const atual = edicao ? d.atual : null;
	const produto = d.produto;
	const nomeProduto = produto ? `${produto.codigo} - ${produto.descricao}` : '';

	// Produto (fixo depois de gravado, como o desktop)
	if (!e.produto && !atual) p('Informe o produto a produzir.');
	else if (!produto) p(`Produto ${e.produto} não encontrado.`);
	else if (!edicao && produto.ativo === 'N') p(`O produto ${nomeProduto} está inativo.`);
	if (atual && e.produto && Number(e.produto) !== Number(atual.produto)) p('O produto da ordem não muda depois de gravado (para produzir outro produto, use "Duplicar" ou crie uma ordem nova).');

	// Quantidade: > 0; na tela, casas decimais da unidade (FRACIONAVEL) e da empresa (DECIMAL_PROD_QTDE), como o desktop
	const quantidade = e.quantidade === undefined && atual ? atual.quantidade : arred(e.quantidade);
	if (!(quantidade > 0)) p('Informe a quantidade a produzir (maior que zero).');
	else if (produto && origem === 'tela') {
		if (produto.fracionavel === 'N' && !Number.isInteger(quantidade)) p(`A unidade ${produto.unidade || 'do produto'} não é fracionável: informe a quantidade a produzir sem casas decimais.`);
		else if (casasDecimais(quantidade) > d.decimais) p(`A quantidade a produzir aceita até ${d.decimais} casa(s) decimal(is) nesta empresa.`);
	}

	// Empresa liberada (Colaboradores > Liberação de filial)
	const filial = e.filial || (atual ? atual.filial : 0) || d.filialPadrao || 0;
	if (!filial) p('Informe a empresa da ordem.');
	else if (!d.empresa) p(`Empresa ${filial} não encontrada.`);
	else if (!d.empresaLiberada) p(`A empresa ${filial} não está liberada para você (Cadastros > Colaboradores > Liberação de filial).`);

	// Roteiro do produto ou do grupo do produto (services/ppcp/roteiro.js); sem nenhum, não grava (decisão 5)
	const roteiro = d.roteiro;
	if (produto && !roteiro) {
		p(d.erroRoteiro || `O produto ${nomeProduto} não tem roteiro de produção (nem o grupo dele). Cadastre o roteiro em PPCP > Cadastros > Roteiros de produção.`);
	}

	// Operações: as etapas do roteiro escolhido ou as enviadas (editadas); ao menos uma (decisão 6)
	const opsEntrada = e.operacoes !== undefined ? e.operacoes : (atual ? atual.operacoesLista.map((o) => ({ ...o, id: o.id })) : (d.etapasRoteiro || []).map((et) => ({ id: 0, etapa: Number(et.etapa) })));
	const operacoes = [];
	const etapasVistas = new Set();
	opsEntrada.forEach((o, i) => {
		const n = i + 1;
		const existente = o.id && atual ? atual.operacoes.get(Number(o.id)) : null;
		if (o.id && atual && !existente) { p(`Operação ${n}: não pertence a esta ordem.`); return; }
		const etapa = Number(o.etapa) || (existente ? existente.etapa : 0);
		const info = d.etapas.get(etapa) || (existente && existente.etapa === etapa ? existente : null);
		if (!etapa || !info) { p(`Operação ${n}: escolha uma etapa de um roteiro do produto ou do grupo do produto.`); return; }
		if (etapasVistas.has(etapa)) p(`Operação ${n} (${info.descricao || etapa}): a mesma etapa aparece mais de uma vez na ordem.`);
		etapasVistas.add(etapa);
		const base = existente && existente.etapa === etapa ? existente : info;
		const tempo = normalizarTempo(o.tempo === undefined ? base.tempo : o.tempo);
		const setup = normalizarTempo(o.setup === undefined ? base.setup : o.setup);
		if (tempo === null) p(`Operação ${n} (${info.descricao}): tempo previsto inválido (use horas:minutos:segundos).`);
		if (setup === null) p(`Operação ${n} (${info.descricao}): setup inválido (use horas:minutos:segundos).`);
		const recurso = o.recurso === undefined ? Number(base.recurso) || 0 : o.recurso;
		const celula = o.celula === undefined ? Number(base.celula) || 0 : o.celula;
		const ferramenta = o.ferramenta === undefined ? Number(base.ferramenta) || 0 : o.ferramenta;
		const ferramentaTipo = o.ferramenta === undefined ? base.ferramenta_tipo || 'F' : o.ferramenta_tipo;
		// Só confere o vínculo escolhido na tela/gerador; o que veio da etapa do roteiro (ou já estava na OP) vale como está
		const mudou = (v, antigo) => Number(v) !== (Number(antigo) || 0);
		if (recurso && mudou(recurso, base.recurso) && !d.recursos.has(recurso)) p(`Operação ${n} (${info.descricao}): recurso ${recurso} não encontrado ou inativo.`);
		if (celula && mudou(celula, base.celula) && !d.celulas.has(celula)) p(`Operação ${n} (${info.descricao}): célula de trabalho ${celula} não encontrada ou inativa.`);
		if (ferramenta && mudou(ferramenta, base.ferramenta) && !(ferramentaTipo === 'C' ? d.conjuntos : d.ferramentas).has(ferramenta)) {
			p(`Operação ${n} (${info.descricao}): ${ferramentaTipo === 'C' ? 'conjunto' : 'ferramenta'} ${ferramenta} não encontrado(a) ou inativo(a).`);
		}
		operacoes.push({
			id: existente ? existente.id : 0, etapa, roteiro: Number(info.roteiro) || Number(base.roteiro) || 0, descricao: texto(base.descricao),
			tempo: tempo || '00:00:00', setup: setup || '00:00:00', recurso, celula, ferramenta, ferramenta_tipo: ferramenta ? ferramentaTipo : 'F',
			lote_padrao: Number(base.lote_padrao) || 0, tipo_linha: texto(base.tipo_linha), linha_producao: texto(base.linha_producao),
			tempo_padrao: base.tempo_padrao || '00:00:00', sobreposicao: texto(base.sobreposicao) || 'SIM', tempo_sobre: texto(base.tempo_sobre),
			data_inicio: o.data_inicio, data_fim: o.data_fim, apontada: !!(existente && existente.apontada), anterior: existente || null,
		});
	});
	if (roteiro && !operacoes.length) p('Informe ao menos uma operação (etapa do roteiro).');

	// Componentes (empenho): os enviados ou a estrutura × quantidade; ao menos um (decisão 6), setor em todos
	const setorRoteiro = roteiro ? Number(roteiro.setor) || 0 : 0;
	const compEntrada = e.componentes !== undefined ? e.componentes
		: atual && e.quantidade === undefined ? atual.componentesLista
			: escalarEstrutura(d.estrutura || [], quantidade || 0).map((c) => ({ ...c, setor: setorRoteiro }));
	const componentes = [];
	const vistos = new Set();
	compEntrada.forEach((c, i) => {
		const info = d.componentes.get(Number(c.produto));
		const nome = info ? `${info.codigo} - ${info.descricao}` : `Componente ${i + 1}`;
		if (!c.produto || !info) { p(`Componente ${i + 1}: produto ${c.produto || ''} não encontrado.`); return; }
		if (produto && Number(c.produto) === Number(produto.codigo)) p(`${nome}: o próprio produto da ordem não pode ser componente dele.`);
		if (vistos.has(Number(c.produto))) p(`${nome}: o componente aparece mais de uma vez.`);
		vistos.add(Number(c.produto));
		const q = arred(c.quantidade);
		if (!(q > 0)) p(`${nome}: informe a quantidade (maior que zero).`);
		const anterior = atual ? atual.componentes.get(Number(c.produto)) : null;
		const setor = Number(c.setor) || 0;
		// Sem roteiro (já recusado acima) não há setor padrão: a falta do setor só é acusada depois de escolher o roteiro
		if (!setor) { if (roteiro) p(`${nome}: informe o setor de onde sai o estoque${!setorRoteiro && roteiro ? ' (o roteiro não tem setor de estoque)' : ''}.`); }
		else if (!d.setores.has(setor) && !(anterior && Number(anterior.setor) === setor)) p(`${nome}: setor ${setor} não encontrado ou inativo.`);
		componentes.push({ produto: Number(c.produto), descricao: info.descricao, quantidade: q, setor, custo: anterior ? Number(anterior.custo) || 0 : Number(info.custo) || 0, serie: info.serie });
	});
	if (produto && roteiro && !componentes.length) p(`Informe ao menos um componente (estrutura do produto). ${d.estrutura && d.estrutura.length ? '' : 'O produto não tem estrutura cadastrada (Cadastros > Produtos > Estrutura).'}`.trim());

	// Série: produto e algum componente controlados por série, com o controle do sistema diferente de "por lote" -> no máximo 1
	if (produto && produto.serie === 'S' && d.parametros.contrLoteSerie !== 'L' && componentes.some((c) => c.serie === 'S') && quantidade > 1) {
		p('Produto e componente controlados por série: a ordem produz no máximo 1 unidade (cada série corresponde a uma unidade).');
	}

	// Pedidos de venda / ordens de serviço: situação aceita, mesma empresa (decisão 7), contém o produto, soma <= quantidade
	const pedEntrada = e.pedidos !== undefined ? e.pedidos : (atual ? atual.pedidosLista : []);
	const pedidos = [];
	const chaves = new Set();
	pedEntrada.forEach((pe) => {
		const ped = d.pedidos.get(Number(pe.pedido));
		const rot = `Pedido ${pe.pedido}${pe.item ? `, item ${pe.item}` : ''}`;
		if (!pe.pedido || !ped) { p(`${rot}: pedido não encontrado.`); return; }
		const chave = `${pe.pedido}:${pe.item || 0}`;
		if (chaves.has(chave)) p(`${rot}: aparece mais de uma vez.`);
		chaves.add(chave);
		if (!situacaoAceita(ped.tipo, ped.situacao)) {
			p(`${rot}: a situação do ${String(ped.tipo) === '3' ? 'ordem de serviço' : 'pedido'} (${NOMES_SITUACAO_PEDIDO[ped.situacao] || ped.situacao}) não permite produção; aceitas: ${(String(ped.tipo) === '3' ? SITUACOES_OS : SITUACOES_PEDIDO).map((s) => NOMES_SITUACAO_PEDIDO[s]).join(', ')}.`);
		}
		if (filial && Number(ped.filial) !== Number(filial)) p(`${rot}: é da empresa ${ped.filial} e a ordem é da empresa ${filial}; a ordem precisa ser da mesma empresa do pedido.`);
		else if (!ped.liberada) p(`${rot}: a empresa do pedido não está liberada para você.`);
		let item = null;
		if (pe.item) {
			item = ped.itens.get(Number(pe.item));
			if (!item) { p(`${rot}: o item não existe no pedido.`); return; }
			const doProduto = produto && Number(item.produto) === Number(produto.codigo);
			// No gerador, a OP pode ser de um conjunto intermediário da estrutura do produto do item
			if (!doProduto && !(origem === 'gerador' && item.naEstrutura)) p(`${rot}: o item não é do produto da ordem.`);
		} else if (produto && !ped.temProduto && !(origem === 'gerador' && ped.temNaEstrutura)) {
			p(`${rot}: o pedido não tem o produto da ordem.`);
		}
		const q = pe.quantidade === null || pe.quantidade === undefined ? null : arred(pe.quantidade);
		if (pe.item && !(q > 0)) p(`${rot}: informe a quantidade do item nesta ordem.`);
		pedidos.push({ pedido: Number(pe.pedido), item: pe.item ? Number(pe.item) : null, quantidade: q, ambiente: item ? Number(item.ambiente) || 0 : 0, contato: item ? Number(item.contato) || 0 : 0 });
	});
	const somaPedidos = arred(pedidos.reduce((s, x) => s + (Number(x.quantidade) || 0), 0));
	if (quantidade > 0 && somaPedidos > quantidade) {
		p(`A quantidade dos pedidos (${fmtQtd(somaPedidos)}) é maior que a quantidade a produzir (${fmtQtd(quantidade)}): aumente a quantidade da ordem ou diminua a dos pedidos.`);
	}

	// Responsável: padrão o usuário; outro só com 400.12 (Visualiza todas as produções), decisão 8
	const responsavelBase = atual ? Number(atual.responsavel) || 0 : Number(d.usuario) || 0;
	const responsavel = e.responsavel || responsavelBase;
	const semPermissaoResponsavel = responsavel !== responsavelBase && !d.pode400_12;
	if (!responsavel) p('Informe o responsável pela produção.');
	else if (responsavel !== responsavelBase && !d.responsavel) p(`Responsável ${responsavel} não encontrado ou inativo.`);

	// Código da produção: automático (vazio) ou digitado; com REPETIR_COD_PRODUCAO = N não repete (decisão 3)
	let codProducao = e.cod_producao === undefined ? (atual ? atual.codProducao : '') : normalizarCodigoProducao(e.cod_producao);
	if (codProducao === null) { p('Código da produção: use só números (até 7 dígitos).'); codProducao = ''; }
	if (atual && codProducao === '') codProducao = atual.codProducao;
	if (codProducao && d.parametros.repetir === 'N' && d.codigoEmUso) p(`Já existe uma ordem de produção com o código ${codProducao} (o parâmetro "Permitir repetir o código da produção" está em Não).`);

	// Datas: início obrigatório; previsão calculada (início + tempo e setup das etapas) ou informada, nunca antes do início
	const inicioData = e.inicio === undefined && atual ? lerDataHora(atual.inicio) : lerDataHora(e.inicio);
	if (!inicioData) p('Informe a data e a hora de início (previsão de início).');
	const datas = calcularDatas(inicioData || new Date(), operacoes.map((o) => (o.apontada && o.anterior
		? { ...o, data_inicio: o.anterior.data_inicio, data_fim: o.anterior.data_fim }
		: o)));
	let previsao = datas.previsao;
	if (e.previsao !== undefined) {
		const pv = lerDataHora(e.previsao);
		if (!pv) p('Previsão de término inválida.');
		else previsao = formatarDataHora(pv);
	} else if (atual && e.operacoes === undefined && e.inicio === undefined && atual.previsao) previsao = atual.previsao;
	if (inicioData && lerDataHora(previsao) && lerDataHora(previsao) < inicioData) p('A previsão de término não pode ser antes do início.');

	// Setor do produto acabado: o do parâmetro (SETOR_PRODUTO_ACABADO_PCP_ID) por padrão, trocável; zero = escolher no encerramento
	const setorAcabado = e.setor_acabado !== undefined ? e.setor_acabado : atual ? Number(atual.setorAcabado) || 0 : Number(d.parametros.setorAcabado) || 0;
	if (setorAcabado && !d.setores.has(setorAcabado) && !(atual && Number(atual.setorAcabado) === setorAcabado)) p(`Setor do produto acabado ${setorAcabado} não encontrado ou inativo.`);

	const lote = e.lote !== undefined ? e.lote.trim() : atual ? atual.lote : '';
	if (lote.length > 20) p('Lote: no máximo 20 caracteres.');
	const observacoes = e.observacoes !== undefined ? e.observacoes : atual ? atual.observacoes : '';
	if (observacoes.length > 60000) p('Observações: texto muito longo.');
	const urgente = e.urgente || (atual ? atual.urgente : 'N') || 'N';

	// Características: as enviadas; sem elas, a OP nova leva as do produto e a alteração não mexe nas gravadas
	let caracteristicas = atual ? undefined : d.caracteristicasProduto || [];
	if (e.caracteristicas !== undefined) {
		const c = caracteristicasServico.validar(e.caracteristicas, d.caracteristicas || new Map(), { comTexto: d.caracteristicasTexto !== false });
		c.problemas.forEach(p);
		caracteristicas = c.lista;
	}

	// Alteração: OP encerrada não muda; com apontamento/separação/movimento, quantidade e componentes ficam travados e
	// as operações já apontadas não saem, não mudam e não trocam de posição (como o desktop)
	if (atual) {
		if (atual.situacao === 'E') conflitos.push('A ordem está encerrada e não pode ser alterada (estorne o encerramento antes).');
		if (atual.travas.length) {
			const motivo = atual.travas.join(', ');
			if (quantidade > 0 && arred(quantidade) !== arred(atual.quantidade)) conflitos.push(`A quantidade não pode mudar: a ordem ${motivo}.`);
			const chave = (lista) => lista.map((c) => `${c.produto}|${arred(c.quantidade)}|${Number(c.setor) || 0}`).sort().join(';');
			if (chave(componentes) !== chave(atual.componentesLista)) conflitos.push(`Os componentes não podem mudar: a ordem ${motivo}.`);
		}
		atual.operacoesLista.forEach((o, idx) => {
			if (!o.apontada) return;
			const pos = operacoes.findIndex((x) => x.id === o.id);
			const nome = `A operação ${idx + 1} (${o.descricao || o.etapa})`;
			if (pos < 0) conflitos.push(`${nome} já tem apontamento e não pode ser removida.`);
			else {
				const n = operacoes[pos];
				if (pos !== idx) conflitos.push(`${nome} já tem apontamento e não pode mudar de posição.`);
				if (n.etapa !== o.etapa || n.tempo !== normalizarTempo(o.tempo) || n.setup !== normalizarTempo(o.setup) || n.recurso !== (Number(o.recurso) || 0)
					|| n.celula !== (Number(o.celula) || 0) || n.ferramenta !== (Number(o.ferramenta) || 0)) conflitos.push(`${nome} já tem apontamento e não pode ser alterada.`);
			}
		});
	}

	operacoes.forEach((o, i) => { o.data_inicio = datas.etapas[i].inicio; o.data_fim = datas.etapas[i].fim; });
	const plano = {
		produto: produto ? produto.codigo : 0, produtoDescricao: produto ? produto.descricao : '', quantidade, filial,
		roteiro: roteiro ? { codigo: Number(roteiro.codigo), numero: Number(roteiro.numero), origem: roteiro.origem, grupo: roteiro.grupo ? roteiro.grupo.nome : '' } : null,
		codProducao, inicio: inicioData ? formatarDataHora(inicioData) : null, previsao, setorAcabado, responsavel, lote, observacoes, urgente,
		referencia: d.parametros.codProdProducao === 4 ? (e.referencia || d.referencia || null) : undefined,
		componentes, operacoes, pedidos, caracteristicas,
	};
	return { plano, problemas, conflitos, semPermissaoResponsavel };
}

// ---------------------------------------------------------------- leitura do banco

async function parametros(transaction) {
	const lista = await parametrosCliente.colunasExistentes('parametros', ['REPETIR_COD_PRODUCAO', 'SETOR_PRODUTO_ACABADO_PCP_ID', 'COD_PROD_PRODUCAO', 'CONTR_LOTE_SERIE', 'INDICE']);
	const [r] = lista.length ? await consultar(`SELECT ${lista.join(', ')} FROM ${PRI()}.parametros LIMIT 1`, {}, transaction) : [{}];
	const x = r || {};
	return {
		repetir: String(x.REPETIR_COD_PRODUCAO || 'S').toUpperCase() === 'N' ? 'N' : 'S',
		setorAcabado: Number(x.SETOR_PRODUTO_ACABADO_PCP_ID) || 0,
		codProdProducao: Number(x.COD_PROD_PRODUCAO) || 0,
		contrLoteSerie: String(x.CONTR_LOTE_SERIE || 'L').toUpperCase(),
		indice: Number(x.INDICE) || 0,
	};
}

/** Produtos (o fabricado ou os componentes) com unidade de estoque (fator 1), fracionável, série e custo médio (× índice se indexado). */
async function lerProdutos(codigos, indice, transaction) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, p.CONTR_LOTE_SERIE serie,
			p.GRUPO grupo, (SELECT TRIM(g.NOME) FROM ${PUB()}.cad_pgru g WHERE g.CODIGO = p.GRUPO) grupo_nome, NULLIF(TRIM(p.NUM_ORIGINAL), '') referencia,
			p.APLICACAO aplicacao, IF(p.INDEXADO = 'S', p.CUSTO_MEDIO * :indice, p.CUSTO_MEDIO) custo,
			(SELECT TRIM(u.SIGLA) FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1) unidade,
			(SELECT u.FRACIONAVEL FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1 ORDER BY u.ITEM LIMIT 1) fracionavel
		FROM ${PUB()}.cad_prod p WHERE p.CODIGO IN (:lista)`, { lista, indice }, transaction);
	return new Map(linhas.map((l) => [Number(l.codigo), { ...l, codigo: Number(l.codigo), aplicacao: texto(l.aplicacao), custo: Number(l.custo) || 0, fracionavel: l.fracionavel || 'S' }]));
}

/** Etapas (itemoperacao) dos roteiros que valem para o produto, com o roteiro de cada uma, para validar e para a tela incluir. */
async function etapasAplicaveis(roteiros, transaction) {
	const codigos = roteiros.map((r) => Number(r.codigo)).filter(Boolean);
	const mapa = new Map();
	for (const codigo of codigos) {
		const etapas = await roteiroServico.etapasDoRoteiro(codigo, transaction ? { transaction } : {});
		etapas.forEach((et) => mapa.set(Number(et.codigo), {
			etapa: Number(et.codigo), roteiro: codigo, sequencia: Number(et.sequencia) || 0, descricao: texto(et.descricao), tempo: et.tempo_prev, setup: et.setup,
			recurso: Number(et.cod_recurso) || 0, recurso_nome: texto(et.recurso), celula: Number(et.cod_celula_ter) || 0, celula_nome: texto(et.celula),
			ferramenta: Number(et.ferramenta) || 0, ferramenta_tipo: et.ferramenta_tipo || 'F', ferramenta_nome: texto(et.ferramenta_nome),
			lote_padrao: Number(et.lote_padrao) || 0, tipo_linha: et.tipo_linha, linha_producao: et.linha_producao, tempo_padrao: et.tempo_padrao,
			sobreposicao: et.sobreposicao, tempo_sobre: et.tempo_sobre,
		}));
	}
	return mapa;
}

async function codigosAtivos(tabela, codigos, transaction) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return new Set();
	const ativo = await roteiroServico.soAtivos(tabela, 't');
	const linhas = await consultar(`SELECT t.CODIGO c FROM ${tabela} t WHERE t.CODIGO IN (:lista)${ativo}`, { lista }, transaction);
	return new Set(linhas.map((l) => Number(l.c)));
}

/** O produto está na estrutura (multinível, até 10 níveis) do produto do item? (OP de conjunto intermediário no gerador) */
async function produtoNaEstrutura(raiz, produto, transaction) {
	let nivel = [Number(raiz)];
	const vistos = new Set(nivel);
	for (let i = 0; i < 10 && nivel.length; i += 1) {
		const filhos = await consultar(`SELECT DISTINCT SUBPRODUTO s FROM ${PUB()}.com_prod WHERE PRODUTO IN (:nivel)`, { nivel }, transaction);
		const novos = filhos.map((f) => Number(f.s)).filter((s) => !vistos.has(s));
		if (novos.includes(Number(produto))) return true;
		novos.forEach((s) => vistos.add(s));
		nivel = novos;
	}
	return false;
}

/** Operações de uma OP para a alteração/edição, com a ordem (PRIORIDADE) e se já têm apontamento. */
async function lerOperacoesDaOrdem(id, transaction) {
	const tipo = (await roteiroServico.temColuna('operacao_producao', 'FERRAMENTA_TIPO')) ? "COALESCE(o.FERRAMENTA_TIPO, 'F')" : "'F'";
	const linhas = await consultar(`SELECT o.Id id, o.CODIGO_OP etapa, o.OPERACAO roteiro, TRIM(o.DESCRICAO) descricao, o.TEMPO_PREV tempo, o.SETUP setup,
			o.COD_RECURSO recurso, o.COD_CELULA_TER celula, o.FERRAMENTA ferramenta, ${tipo} ferramenta_tipo, o.LOTE_PADRAO lote_padrao,
			o.TIPO_LINHA tipo_linha, o.LINHA_PRODUCAO linha_producao, o.TEMPO_PADRAO tempo_padrao, o.SOBREPOSICAO sobreposicao, o.TEMPO_SOBRE tempo_sobre,
			IF(o.DATA_INICIO > '1900-01-01', DATE_FORMAT(o.DATA_INICIO, '%Y-%m-%d %H:%i:%s'), NULL) data_inicio,
			IF(o.DATA_FIM > '1900-01-01', DATE_FORMAT(o.DATA_FIM, '%Y-%m-%d %H:%i:%s'), NULL) data_fim, TRIM(o.COD_BARRAS) cod_barras, o.SITUACAO situacao,
			(SELECT a.ID_REGISTRO FROM apontamento a WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR (a.OPERACAO_PRODUCAO_ID IS NULL AND a.COD_BARRAS = o.COD_BARRAS)) ORDER BY a.ID_REGISTRO LIMIT 1) apontamento_id,
			(SELECT a.PRIORIDADE FROM apontamento a WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR (a.OPERACAO_PRODUCAO_ID IS NULL AND a.COD_BARRAS = o.COD_BARRAS)) ORDER BY a.ID_REGISTRO LIMIT 1) prioridade,
			(SELECT TRIM(r.NOME) FROM recursos r WHERE r.CODIGO = o.COD_RECURSO) recurso_nome,
			(SELECT TRIM(c.NOME) FROM celulas_trab c WHERE c.CODIGO = o.COD_CELULA_TER) celula_nome,
			IF(${tipo} = 'C', (SELECT TRIM(cj.DESCRICAO) FROM conjunto cj WHERE cj.CODIGO = o.FERRAMENTA),
				(SELECT TRIM(pf.DESCRICAO) FROM ferramentas f JOIN ${PUB()}.cad_prod pf ON pf.CODIGO = f.PRODUTO WHERE f.CODIGO = o.FERRAMENTA)) ferramenta_nome,
			((SELECT COUNT(*) FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = o.COD_BARRAS)
				+ (SELECT COUNT(*) FROM apontamento_entrada x WHERE x.LIG_ID_OPERACAO = o.COD_BARRAS)
				+ (SELECT COUNT(*) FROM apontamento_parada x WHERE x.LIG_ID_OPERACAO = o.COD_BARRAS)) apontamentos
		FROM operacao_producao o WHERE o.PRODUCAO = :id
		ORDER BY COALESCE((SELECT a.PRIORIDADE FROM apontamento a WHERE a.PRODUCAO = o.PRODUCAO AND (a.OPERACAO_PRODUCAO_ID = o.Id OR (a.OPERACAO_PRODUCAO_ID IS NULL AND a.COD_BARRAS = o.COD_BARRAS)) ORDER BY a.ID_REGISTRO LIMIT 1), o.SEQUENCIA), o.SEQUENCIA, o.Id`,
	{ id }, transaction);
	return linhas.map((o) => {
		const sit = String(o.situacao || '').toUpperCase();
		return {
			...o, id: Number(o.id), etapa: Number(o.etapa) || 0, roteiro: Number(o.roteiro) || 0, recurso: Number(o.recurso) || 0, celula: Number(o.celula) || 0,
			ferramenta: Number(o.ferramenta) || 0, lote_padrao: Number(o.lote_padrao) || 0, descricao: texto(o.descricao),
			tempo: normalizarTempo(o.tempo) || '00:00:00', setup: normalizarTempo(o.setup) || '00:00:00',
			apontada: Number(o.apontamentos) > 0 || (sit !== '' && !sit.startsWith('N')),
		};
	});
}

/** Estado atual da OP para a alteração: cabeçalho, componentes, operações, pedidos e o que trava a quantidade/componentes. */
async function lerAtual(id, transaction) {
	const [op] = await consultar(`SELECT CODIGO codigo, PRODUTO produto, QUANTIDADE quantidade, SITUACAO situacao, FILIAL filial, TRIM(COD_PRODUCAO) cod_producao,
			DATE_FORMAT(INICIO, '%Y-%m-%d %H:%i:%s') inicio, IF(PREVISAO > '1900-01-01', DATE_FORMAT(PREVISAO, '%Y-%m-%d %H:%i:%s'), NULL) previsao,
			SETOR_PRODUTO_ACABADO_ID setor_acabado, PRODUCAO_USUARIO_ID responsavel, TRIM(LOTE) lote, OBSERVACOES observacoes, URGENTE urgente, LOTE_PRODUCAO lote_producao
		FROM producoes WHERE CODIGO = :id`, { id }, transaction);
	if (!op) return null;
	const comps = await consultar('SELECT PRODUTO produto, ITEM item, QUANTIDADE quantidade, SETOR setor, CUSTO custo FROM ajuste_empenho WHERE PRODUCAO = :id ORDER BY ITEM, PRODUTO', { id }, transaction);
	const peds = await consultar('SELECT PEDIDO pedido, ITEM item, QUANTIDADE quantidade FROM ped_prod WHERE PRODUCAO = :id AND PEDIDO > 0 ORDER BY PEDIDO, ITEM', { id }, transaction);
	const operacoes = await lerOperacoesDaOrdem(id, transaction);
	const [uso] = await consultar(`SELECT
		(SELECT COUNT(*) FROM apontamento_detalhe d JOIN apontamento a ON a.COD_BARRAS = d.LIG_ID_OPERACAO WHERE a.PRODUCAO = :id) apontamentos,
		(SELECT COUNT(*) FROM cad_apon c WHERE c.PRODUCAO = :id) antigos,
		(SELECT COUNT(*) FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :id AND m.TIPO IN ('P', 'PU', 'PP', 'PSD', 'PST', 'PED') AND m.LOTE_MONTAGEM_ID IS NULL) movimentos,
		(SELECT COALESCE(SUM(COALESCE(l.QTDE_SEPARADA, 0)), 0) FROM ${PRI()}.lotes_series_orca l WHERE l.LIG_ID_PRODUCAO = :id) separado,
		${require('./ajuste_empenho').sqlAjusteGravado()} ajustado`, { id }, transaction);
	const travas = [];
	if (Number(uso.apontamentos) + Number(uso.antigos) > 0) travas.push('tem apontamento de produção');
	if (Number(uso.movimentos) > 0) travas.push('tem movimento de estoque (encerramento parcial)');
	if (Number(uso.separado) > 0) travas.push('tem estoque separado');
	// Ajuste de empenho gravado (PPCP > Ajuste de empenho, encerramento ou desktop) vira trava (decisão 7 de 19/11/2026):
	// a alteração da OP não apaga nem recria mais os componentes ajustados (utilizado, perdido, setor, lotes, perdas,
	// componente incluído/trocado/excluído); a quantidade também fica, porque recalcularia o previsto dos componentes
	if (Number(uso.ajustado) > 0) travas.push('tem ajuste de empenho gravado (PPCP > Ajuste de empenho)');
	const componentesLista = comps.map((c) => ({ produto: Number(c.produto), quantidade: arred(c.quantidade), setor: Number(c.setor) || 0, custo: Number(c.custo) || 0 }));
	return {
		...op, quantidade: arred(op.quantidade), codProducao: texto(op.cod_producao), setorAcabado: Number(op.setor_acabado) || 0, responsavel: Number(op.responsavel) || 0,
		observacoes: texto(op.observacoes), lote: texto(op.lote), urgente: op.urgente === 'S' ? 'S' : 'N', travas,
		componentes: new Map(componentesLista.map((c) => [c.produto, c])), componentesLista,
		operacoes: new Map(operacoes.map((o) => [o.id, o])), operacoesLista: operacoes,
		pedidosLista: peds.map((x) => ({ pedido: Number(x.pedido), item: x.item === null || Number(x.item) === 0 ? null : Number(x.item), quantidade: x.quantidade === null ? null : arred(x.quantidade) })),
	};
}

/** Pedidos citados na entrada: tipo, situação, empresa, itens (SEQUENCIA -> produto, quantidade, ambiente, contato). */
async function lerPedidos(req, lista, produto, origem, transaction) {
	const codigos = [...new Set(lista.map((x) => Number(x.pedido)).filter((c) => c > 0))];
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const cab = await consultar(`SELECT CODIGO codigo, TIPO tipo, TRIM(SITUACAO) situacao, FILIAL filial FROM ${PRI()}.cad_orca WHERE CODIGO IN (:codigos)`, { codigos }, transaction);
	const itens = await consultar(`SELECT ORCAMENTO pedido, SEQUENCIA sequencia, PRODUTO produto, QUANTIDADE quantidade, AMBIENTE ambiente, CONTATO_ID contato
		FROM ${PRI()}.pro_orca WHERE ORCAMENTO IN (:codigos)`, { codigos }, transaction);
	for (const c of cab) {
		const doPedido = itens.filter((i) => Number(i.pedido) === Number(c.codigo));
		const mapaItens = new Map();
		for (const i of doPedido) {
			const naEstrutura = origem === 'gerador' && produto && Number(i.produto) !== Number(produto) && lista.some((x) => Number(x.pedido) === Number(c.codigo) && Number(x.item) === Number(i.sequencia))
				? await produtoNaEstrutura(i.produto, produto, transaction) : false;
			mapaItens.set(Number(i.sequencia), { ...i, naEstrutura });
		}
		const temProduto = doPedido.some((i) => Number(i.produto) === Number(produto));
		let temNaEstrutura = false;
		if (origem === 'gerador' && !temProduto && produto) {
			for (const i of doPedido) { if (await produtoNaEstrutura(i.produto, produto, transaction)) { temNaEstrutura = true; break; } }
		}
		mapa.set(Number(c.codigo), { ...c, tipo: String(c.tipo), liberada: await filiais.liberada(req, c.filial), itens: mapaItens, temProduto, temNaEstrutura });
	}
	return mapa;
}

/**
 * Lê do banco tudo o que validar() precisa. ctx: { req, codigo (alteração), origem, transaction }.
 */
async function carregar(e, ctx) {
	const { req, transaction = null } = ctx;
	const edicao = !!ctx.codigo;
	const atual = edicao ? await lerAtual(ctx.codigo, transaction) : null;
	if (edicao && !atual) throw new ErroOrdem(404, `Ordem de produção ${ctx.codigo} não encontrada.`);
	const par = await parametros(transaction);
	const produtoId = atual ? Number(atual.produto) : Number(e.produto) || 0;

	// Empresa: a informada; sem ela, a do primeiro pedido; sem pedido, a do login
	let filialPadrao = 0;
	if (!e.filial && !atual) {
		const primeiro = (e.pedidos || [])[0];
		if (primeiro && primeiro.pedido) {
			const [ped] = await consultar(`SELECT FILIAL f FROM ${PRI()}.cad_orca WHERE CODIGO = :c`, { c: primeiro.pedido }, transaction);
			filialPadrao = ped ? Number(ped.f) : 0;
		}
		if (!filialPadrao) {
			const emp = await parametrosCliente.empresaDoLogin();
			filialPadrao = emp ? Number(emp.filial) : 0;
		}
	}
	const filial = e.filial || (atual ? Number(atual.filial) : 0) || filialPadrao;
	const [empresa] = filial ? await consultar(`SELECT FILIAL filial, DECIMAL_PROD_QTDE decimais FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }, transaction) : [];

	const produtos = await lerProdutos([produtoId], par.indice, transaction);
	const produto = produtos.get(produtoId) || null;

	// Roteiro: o escolhido (do produto ou do grupo) ou a regra do serviço de roteiro; na alteração, o roteiro da OP
	let roteiro = null;
	let erroRoteiro = '';
	let roteiros = [];
	if (produto) {
		try {
			let escolhido = e.roteiro_id || 0;
			if (!escolhido && atual) {
				const [r] = await consultar('SELECT MAX(OPERACAO) r FROM operacao_producao WHERE PRODUCAO = :id AND OPERACAO > 0', { id: ctx.codigo }, transaction);
				escolhido = Number(r && r.r) || 0;
			}
			try {
				roteiro = await roteiroServico.roteiroDoProduto(produtoId, { roteiroId: escolhido }, transaction ? { transaction } : {});
			} catch (er) {
				// Na alteração, o roteiro gravado na OP pode não valer mais (apagado/trocado): usa a regra do serviço
				if (!(er instanceof roteiroServico.ErroRoteiro) || e.roteiro_id) throw er;
				roteiro = await roteiroServico.roteiroDoProduto(produtoId, null, transaction ? { transaction } : {});
			}
			roteiros = roteiro ? roteiro.alternativas : [];
		} catch (er) {
			if (!(er instanceof roteiroServico.ErroRoteiro)) throw er;
			erroRoteiro = er.message;
		}
	}
	const etapas = await etapasAplicaveis(roteiros, transaction);
	const etapasRoteiro = roteiro ? [...etapas.values()].filter((et) => et.roteiro === Number(roteiro.codigo)).sort((a, b) => a.sequencia - b.sequencia || a.etapa - b.etapa) : [];

	const estrutura = produto ? await consultar(`SELECT SUBPRODUTO subproduto, QUANTIDADE quantidade FROM ${PUB()}.com_prod WHERE PRODUTO = :p ORDER BY SEQ, CODIGO`, { p: produtoId }, transaction) : [];
	const compCodigos = [...(e.componentes || []).map((c) => c.produto), ...estrutura.map((c) => c.subproduto), ...(atual ? atual.componentesLista.map((c) => c.produto) : [])];
	const componentes = await lerProdutos(compCodigos, par.indice, transaction);

	const ops = e.operacoes || [];
	const setores = new Set((await consultar(`SELECT CODIGO c FROM ${PRI()}.setores WHERE COALESCE(ATIVO, 'S') <> 'N'`, {}, transaction)).map((s) => Number(s.c)));
	const [recursos, celulas, ferramentas, conjuntos] = await Promise.all([
		codigosAtivos('recursos', ops.map((o) => o.recurso), transaction),
		codigosAtivos('celulas_trab', ops.map((o) => o.celula), transaction),
		codigosAtivos('ferramentas', ops.filter((o) => o.ferramenta_tipo !== 'C').map((o) => o.ferramenta), transaction),
		codigosAtivos('conjunto', ops.filter((o) => o.ferramenta_tipo === 'C').map((o) => o.ferramenta), transaction),
	]);

	const pedidos = await lerPedidos(req, e.pedidos || (atual ? atual.pedidosLista : []), produtoId, ctx.origem, transaction);

	const caracteristicas = await caracteristicasServico.cadastro((e.caracteristicas || []).map((c) => c.caracteristica), transaction);
	const caracteristicasTexto = e.caracteristicas ? await caracteristicasServico.temTexto() : true;
	const caracteristicasProduto = !edicao && !e.caracteristicas ? await caracteristicasServico.doProduto(produtoId, transaction) : [];

	const usuario = Number(req && req.userId) || 0;
	const pode400_12 = await helper.verificarPermissao('400.12', usuario);
	const responsavelId = e.responsavel || 0;
	const [responsavel] = responsavelId ? await consultar(`SELECT CODIGO c FROM ${PUB()}.cad_vend WHERE CODIGO = :c AND COALESCE(ATIVO, 'S') <> 'N'`, { c: responsavelId }, transaction) : [];

	let codigoEmUso = false;
	const cod = e.cod_producao === undefined ? '' : normalizarCodigoProducao(e.cod_producao);
	if (cod) {
		const [u] = await consultar('SELECT CODIGO c FROM producoes WHERE COD_PRODUCAO = :cod AND CODIGO <> :id LIMIT 1', { cod, id: ctx.codigo || 0 }, transaction);
		codigoEmUso = !!u;
	}
	let referencia = null;
	if (par.codProdProducao === 4 && produtoId) {
		const [r] = await consultar(`SELECT COD_PROD_REFERENCIA c FROM ${PUB()}.cad_prod_referencia WHERE LIG_COD_PRODUTO = :p ORDER BY COD_PROD_REFERENCIA LIMIT 1`, { p: produtoId }, transaction);
		referencia = r ? Number(r.c) : null;
	}

	return {
		atual, parametros: par, produto, empresa: empresa || null, empresaLiberada: filial ? await filiais.liberada(req, filial) : false, filialPadrao,
		decimais: empresa && empresa.decimais !== null && empresa.decimais !== undefined ? Number(empresa.decimais) : 3,
		roteiro, erroRoteiro, roteiros, etapas, etapasRoteiro, estrutura, componentes, setores, recursos, celulas, ferramentas, conjuntos,
		pedidos, usuario, pode400_12, responsavel: responsavel || null, codigoEmUso, referencia, caracteristicas, caracteristicasTexto, caracteristicasProduto,
	};
}

/**
 * Lê e valida a entrada (tela, gerador ou saldo). Devolve o plano para criar/alterar ou lança ErroOrdem.
 * ctx: { req, codigo (alteração), origem: 'tela' | 'gerador' | 'saldo', transaction, prefixoMensagem }.
 */
async function montar(entrada, ctx) {
	const e = normalizarEntrada(entrada);
	const d = await carregar(e, ctx);
	const r = validar(e, d, { origem: ctx.origem || 'tela', edicao: !!ctx.codigo });
	const prefixo = ctx.prefixoMensagem ? `${ctx.prefixoMensagem}: ` : '';
	if (r.semPermissaoResponsavel) {
		const { mensagem } = require('../../middlewares/permissao_ppcp');
		throw new ErroOrdem(403, mensagem('400.12'));
	}
	if (r.conflitos.length) throw new ErroOrdem(409, `${prefixo}${r.conflitos.join(' ')}`, r.conflitos);
	if (r.problemas.length) throw new ErroOrdem(422, `${prefixo}${r.problemas.join(' ')}`, r.problemas.map((x) => `${prefixo}${x}`));
	r.plano.dados = d;
	return r.plano;
}

// ---------------------------------------------------------------- gravação (na transação de quem chama)

async function temTipoFerramentaNaOperacao() {
	return roteiroServico.temColuna('operacao_producao', 'FERRAMENTA_TIPO');
}

/** Código da produção automático: o número da OP com 7 dígitos; se já usado por outra OP, o próximo livre (como o desktop). */
async function codigoAutomatico(id, transaction) {
	let n = Number(id);
	for (let i = 0; i < 1000; i += 1, n += 1) {
		const cod = String(n).padStart(7, '0').slice(-7);
		const [u] = await consultar('SELECT CODIGO FROM producoes WHERE COD_PRODUCAO = :cod AND CODIGO <> :id LIMIT 1 FOR UPDATE', { cod, id }, transaction);
		if (!u) return cod;
	}
	return String(id).padStart(7, '0').slice(-7);
}

const dataDe = (t) => String(t).slice(0, 10);
const horaDe = (t) => String(t).slice(11, 19);

async function inserirOperacao(producaoId, o, posicao, comTipo, transaction) {
	const codBarras = await roteiroServico.codigoBarrasLivre(producaoId, o.etapa, { transaction });
	const [opId] = await executar(`INSERT INTO operacao_producao (PRODUCAO, COD_BARRAS, SEQUENCIA, CODIGO_OP, OPERACAO, TEMPO_PREV, COD_RECURSO, COD_CELULA_TER, SETUP,
			LOTE_PADRAO, FERRAMENTA, DESCRICAO, TIPO_LINHA, LINHA_PRODUCAO, TEMPO_PADRAO, SOBREPOSICAO, TEMPO_SOBRE, SITUACAO, DATA_INICIO, DATA_FIM${comTipo ? ', FERRAMENTA_TIPO' : ''})
		VALUES (:producaoId, :codBarras, :posicao, :etapa, :roteiro, :tempo, :recurso, :celula, :setup, :lote, :ferramenta, :descricao, :tipoLinha, :linha, :tempoPadrao,
			:sobreposicao, :tempoSobre, 'NÃO INICIADA', :ini, :fim${comTipo ? ', :tipo' : ''})`, {
		producaoId, codBarras, posicao, etapa: o.etapa, roteiro: o.roteiro, tempo: o.tempo, recurso: o.recurso, celula: o.celula, setup: o.setup,
		lote: o.lote_padrao, ferramenta: o.ferramenta, descricao: String(o.descricao || '').slice(0, 100), tipoLinha: o.tipo_linha || '', linha: o.linha_producao || '',
		tempoPadrao: o.tempo_padrao || '00:00:00', sobreposicao: o.sobreposicao || 'SIM', tempoSobre: o.tempo_sobre || '', ini: o.data_inicio, fim: o.data_fim,
		tipo: o.ferramenta_tipo === 'C' ? 'C' : 'F',
	}, transaction);
	await executar(`INSERT INTO apontamento (PRODUCAO, ITEM, PRIORIDADE, COD_BARRAS, OPERACAO, DATA_INICIO, DATA_TERMINO, HORA_INICIO, HORA_TERMINO, TEMPO_PREV, SITUACAO, OPERACAO_PRODUCAO_ID)
		VALUES (:producaoId, :posicao, :posicao, :codBarras, :etapa, :di, :df, :hi, :hf, :tempo, 'NAO INICIADA', :opId)`, {
		producaoId, posicao, codBarras, etapa: o.etapa, di: dataDe(o.data_inicio), df: dataDe(o.data_fim), hi: horaDe(o.data_inicio), hf: horaDe(o.data_fim), tempo: o.tempo, opId,
	}, transaction);
	return opId;
}

async function gravarComponentes(producaoId, componentes, transaction) {
	let item = 0;
	for (const c of componentes) {
		item += 1;
		await executar('INSERT INTO ajuste_empenho (PRODUCAO, PRODUTO, ITEM, QUANTIDADE, CUSTO, SETOR) VALUES (:producaoId, :produto, :item, :quantidade, :custo, :setor)',
			{ producaoId, produto: c.produto, item, quantidade: c.quantidade, custo: c.custo, setor: c.setor }, transaction);
	}
}

async function gravarPedidos(producaoId, pedidos, transaction) {
	await executar('DELETE FROM ped_prod WHERE PRODUCAO = :producaoId', { producaoId }, transaction);
	for (const x of pedidos) {
		await executar('INSERT INTO ped_prod (PRODUCAO, PEDIDO, ITEM, AMBIENTE_ID, CONTATO_ID, QUANTIDADE) VALUES (:producaoId, :pedido, :item, :ambiente, :contato, :quantidade)',
			{ producaoId, pedido: x.pedido, item: x.item, ambiente: x.ambiente || null, contato: x.contato || null, quantidade: x.quantidade }, transaction);
	}
}

/** Grava a OP nova. Devolve { codigo, codProducao }. Não movimenta estoque. */
async function criar(plano, { transaction } = {}) {
	if (!transaction) throw new Error('criar: informe a transação.');
	if (plano.codProducao) {
		// Trava a faixa do código digitado (índice IDX_PRODUCOES_COD_PRODUCAO) para duas gravações simultâneas não repetirem
		const [u] = await consultar('SELECT CODIGO FROM producoes WHERE COD_PRODUCAO = :cod LIMIT 1 FOR UPDATE', { cod: plano.codProducao }, transaction);
		if (u && plano.dados && plano.dados.parametros.repetir === 'N') throw new ErroOrdem(422, `Já existe uma ordem de produção com o código ${plano.codProducao}.`, [`Já existe uma ordem de produção com o código ${plano.codProducao}.`]);
	}
	const comReferencia = plano.referencia !== undefined;
	const [codigo] = await executar(`INSERT INTO producoes (PRODUTO, QUANTIDADE, LOTE, INICIO, PREVISAO, URGENTE, OBSERVACOES, SITUACAO, TERMINO, COD_PRODUCAO, FILIAL,
			SETOR_PRODUTO_ACABADO_ID, PRODUCAO_USUARIO_ID${comReferencia ? ', referencia' : ''})
		VALUES (:produto, :quantidade, :lote, :inicio, :previsao, :urgente, :observacoes, 'A', '0000-00-00 00:00:00', :cod, :filial, :setor, :responsavel${comReferencia ? ', :referencia' : ''})`, {
		produto: plano.produto, quantidade: plano.quantidade, lote: plano.lote, inicio: plano.inicio, previsao: plano.previsao, urgente: plano.urgente,
		observacoes: plano.observacoes, cod: plano.codProducao || '', filial: plano.filial, setor: plano.setorAcabado || null, responsavel: plano.responsavel,
		referencia: plano.referencia || null,
	}, transaction);
	const codProducao = plano.codProducao || await codigoAutomatico(codigo, transaction);
	if (!plano.codProducao) await executar('UPDATE producoes SET COD_PRODUCAO = :cod WHERE CODIGO = :codigo', { cod: codProducao, codigo }, transaction);

	await gravarComponentes(codigo, plano.componentes, transaction);
	const comTipo = await temTipoFerramentaNaOperacao();
	let posicao = 0;
	for (const o of plano.operacoes) {
		posicao += 1;
		await inserirOperacao(codigo, o, posicao, comTipo, transaction);
	}
	await gravarPedidos(codigo, plano.pedidos, transaction);
	if (plano.caracteristicas && plano.caracteristicas.length) await caracteristicasServico.gravar(codigo, plano.caracteristicas, transaction);
	return { codigo: Number(codigo), codProducao };
}

/** Grava a alteração da OP (montar com ctx.codigo antes). Atualiza as operações no lugar; não movimenta estoque. */
async function alterar(codigo, plano, { transaction } = {}) {
	if (!transaction) throw new Error('alterar: informe a transação.');
	const atual = plano.dados.atual;
	if (plano.codProducao && plano.codProducao !== atual.codProducao) {
		const [u] = await consultar('SELECT CODIGO FROM producoes WHERE COD_PRODUCAO = :cod AND CODIGO <> :codigo LIMIT 1 FOR UPDATE', { cod: plano.codProducao, codigo }, transaction);
		if (u && plano.dados.parametros.repetir === 'N') throw new ErroOrdem(422, `Já existe uma ordem de produção com o código ${plano.codProducao}.`, [`Já existe uma ordem de produção com o código ${plano.codProducao}.`]);
	}
	await executar(`UPDATE producoes SET FILIAL = :filial, QUANTIDADE = :quantidade, LOTE = :lote, INICIO = :inicio, PREVISAO = :previsao, URGENTE = :urgente,
			OBSERVACOES = :observacoes, COD_PRODUCAO = :cod, SETOR_PRODUTO_ACABADO_ID = :setor, PRODUCAO_USUARIO_ID = :responsavel WHERE CODIGO = :codigo`, {
		codigo, filial: plano.filial, quantidade: plano.quantidade, lote: plano.lote, inicio: plano.inicio, previsao: plano.previsao, urgente: plano.urgente,
		observacoes: plano.observacoes, cod: plano.codProducao, setor: plano.setorAcabado || null, responsavel: plano.responsavel,
	}, transaction);

	// Componentes: sem trava, substituídos (mesmo número de ITEM 1..n do desktop); com trava (apontamento, movimento,
	// separação ou ajuste de empenho gravado), validar() já garantiu que não mudaram e o empenho fica como está
	if (!atual.travas.length) {
		await executar('DELETE FROM ajuste_empenho WHERE PRODUCAO = :codigo', { codigo }, transaction);
		await gravarComponentes(codigo, plano.componentes, transaction);
	}

	// Operações: removidas (sem apontamento) saem; as que ficam são atualizadas no lugar; as novas são incluídas
	const comTipo = await temTipoFerramentaNaOperacao();
	const ficam = new Set(plano.operacoes.filter((o) => o.id).map((o) => o.id));
	for (const o of atual.operacoesLista) {
		if (ficam.has(o.id)) continue;
		await executar('DELETE FROM apontamento WHERE PRODUCAO = :codigo AND (OPERACAO_PRODUCAO_ID = :id OR (OPERACAO_PRODUCAO_ID IS NULL AND COD_BARRAS = :cb))', { codigo, id: o.id, cb: o.cod_barras }, transaction);
		await executar('DELETE FROM operacao_producao WHERE Id = :id', { id: o.id }, transaction);
	}
	let posicao = 0;
	for (const o of plano.operacoes) {
		posicao += 1;
		if (!o.id) { await inserirOperacao(codigo, o, posicao, comTipo, transaction); continue; }
		if (o.apontada) {
			await executar('UPDATE apontamento SET ITEM = :posicao, PRIORIDADE = :posicao WHERE PRODUCAO = :codigo AND (OPERACAO_PRODUCAO_ID = :id OR (OPERACAO_PRODUCAO_ID IS NULL AND COD_BARRAS = :cb))',
				{ posicao, codigo, id: o.id, cb: o.anterior.cod_barras }, transaction);
			continue;
		}
		const codBarras = await roteiroServico.codigoBarrasLivre(codigo, o.etapa, { transaction, atual: o.anterior.cod_barras });
		await executar(`UPDATE operacao_producao SET COD_BARRAS = :codBarras, SEQUENCIA = :posicao, CODIGO_OP = :etapa, OPERACAO = :roteiro, TEMPO_PREV = :tempo,
				COD_RECURSO = :recurso, COD_CELULA_TER = :celula, SETUP = :setup, FERRAMENTA = :ferramenta, DESCRICAO = :descricao, DATA_INICIO = :ini, DATA_FIM = :fim
				${comTipo ? ', FERRAMENTA_TIPO = :tipo' : ''} WHERE Id = :id`, {
			id: o.id, codBarras, posicao, etapa: o.etapa, roteiro: o.roteiro || o.anterior.roteiro || 0, tempo: o.tempo, recurso: o.recurso, celula: o.celula, setup: o.setup,
			ferramenta: o.ferramenta, descricao: String(o.descricao || '').slice(0, 100), ini: o.data_inicio, fim: o.data_fim, tipo: o.ferramenta_tipo === 'C' ? 'C' : 'F',
		}, transaction);
		const [, linhas] = await executar(`UPDATE apontamento SET ITEM = :posicao, PRIORIDADE = :posicao, COD_BARRAS = :codBarras, OPERACAO = :etapa, TEMPO_PREV = :tempo,
				DATA_INICIO = :di, DATA_TERMINO = :df, HORA_INICIO = :hi, HORA_TERMINO = :hf, OPERACAO_PRODUCAO_ID = :id
			WHERE PRODUCAO = :codigo AND (OPERACAO_PRODUCAO_ID = :id OR (OPERACAO_PRODUCAO_ID IS NULL AND COD_BARRAS = :cb))`, {
			posicao, codBarras, etapa: o.etapa, tempo: o.tempo, di: dataDe(o.data_inicio), df: dataDe(o.data_fim), hi: horaDe(o.data_inicio), hf: horaDe(o.data_fim),
			id: o.id, codigo, cb: o.anterior.cod_barras,
		}, transaction);
		if (!o.anterior.apontamento_id && !linhas) {
			await executar(`INSERT INTO apontamento (PRODUCAO, ITEM, PRIORIDADE, COD_BARRAS, OPERACAO, DATA_INICIO, DATA_TERMINO, HORA_INICIO, HORA_TERMINO, TEMPO_PREV, SITUACAO, OPERACAO_PRODUCAO_ID)
				VALUES (:codigo, :posicao, :posicao, :codBarras, :etapa, :di, :df, :hi, :hf, :tempo, 'NAO INICIADA', :id)`, {
				codigo, posicao, codBarras, etapa: o.etapa, di: dataDe(o.data_inicio), df: dataDe(o.data_fim), hi: horaDe(o.data_inicio), hf: horaDe(o.data_fim), tempo: o.tempo, id: o.id,
			}, transaction);
		}
	}
	await gravarPedidos(codigo, plano.pedidos, transaction);
	if (plano.caracteristicas !== undefined) await caracteristicasServico.gravar(codigo, plano.caracteristicas, transaction);
	return { codigo: Number(codigo), codProducao: plano.codProducao };
}

// ---------------------------------------------------------------- auditoria (depois do commit)

const ROTULOS = {
	produto: 'Produto', quantidade: 'Quantidade a produzir', roteiro: 'Roteiro', empresa: 'Empresa', cod_producao: 'Código da produção', inicio: 'Início',
	previsao: 'Previsão de término', setor_acabado: 'Setor do produto acabado', responsavel: 'Responsável', lote: 'Lote', urgente: 'Urgente',
	observacoes: 'Observações', componentes: 'Componentes', operacoes: 'Operações', pedidos: 'Pedidos de venda', caracteristicas: 'Características', origem: 'Origem',
};
const dataLog = (t) => (t && String(t) > '1900' ? String(t).slice(0, 16).replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : '');

/** Registro da OP no formato do log (mesmos rótulos da tela), lido do banco. */
async function registroParaLog(codigo, transaction = null) {
	const [op] = await consultar(`SELECT p.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, p.QUANTIDADE quantidade, p.FILIAL filial, TRIM(p.COD_PRODUCAO) cod_producao,
			DATE_FORMAT(p.INICIO, '%Y-%m-%d %H:%i') inicio, DATE_FORMAT(p.PREVISAO, '%Y-%m-%d %H:%i') previsao, p.SETOR_PRODUTO_ACABADO_ID setor,
			(SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = p.SETOR_PRODUTO_ACABADO_ID) setor_nome, p.PRODUCAO_USUARIO_ID responsavel,
			(SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = p.PRODUCAO_USUARIO_ID) responsavel_nome,
			(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL) empresa,
			TRIM(p.LOTE) lote, p.URGENTE urgente, p.OBSERVACOES observacoes
		FROM producoes p LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO WHERE p.CODIGO = :codigo`, { codigo }, transaction);
	if (!op) return null;
	const comps = await consultar(`SELECT ae.PRODUTO produto, TRIM(pr.DESCRICAO) descricao, ae.QUANTIDADE quantidade, ae.SETOR setor
		FROM ajuste_empenho ae LEFT JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = ae.PRODUTO WHERE ae.PRODUCAO = :codigo ORDER BY ae.ITEM, ae.PRODUTO`, { codigo }, transaction);
	const ops = await lerOperacoesDaOrdem(codigo, transaction);
	const peds = await consultar('SELECT PEDIDO pedido, ITEM item, QUANTIDADE quantidade FROM ped_prod WHERE PRODUCAO = :codigo AND PEDIDO > 0 ORDER BY PEDIDO, ITEM', { codigo }, transaction);
	const caracs = await caracteristicasServico.daOrdem(codigo, transaction);
	const roteiros = [...new Set(ops.map((o) => o.roteiro).filter(Boolean))];
	let roteiroTexto = '';
	if (roteiros.length) {
		const comGrupo = await roteiroServico.temRoteiroGrupo();
		const [r] = await consultar(`SELECT ROTEIRO numero, COD_PRODUTO produto, ${comGrupo ? 'GRUPO_ID' : '0'} grupo FROM operacoes WHERE CODIGO = :c`, { c: Math.max(...roteiros) }, transaction);
		roteiroTexto = r ? `Roteiro ${r.numero} ${Number(r.produto) === 0 && Number(r.grupo) > 0 ? 'do grupo' : 'do produto'}` : '';
	}
	return {
		produto: `${op.produto} - ${op.descricao || ''}`, quantidade: fmtQtd(op.quantidade), roteiro: roteiroTexto, empresa: `${op.filial} - ${op.empresa || ''}`,
		cod_producao: op.cod_producao, inicio: dataLog(op.inicio), previsao: dataLog(op.previsao),
		setor_acabado: Number(op.setor) ? `${op.setor} - ${op.setor_nome || ''}` : '', responsavel: Number(op.responsavel) ? `${op.responsavel} - ${op.responsavel_nome || ''}` : '',
		lote: op.lote || '', urgente: op.urgente === 'S' ? 'S' : 'N', observacoes: texto(op.observacoes),
		componentes: comps.map((c) => `${c.produto} ${c.descricao || ''}: ${fmtQtd(c.quantidade)} (setor ${c.setor})`).join('; '),
		operacoes: ops.map((o, i) => `${i + 1}. ${o.descricao || o.etapa} ${o.tempo}${o.setup !== '00:00:00' ? ` + setup ${o.setup}` : ''}${o.recurso ? ` · recurso ${o.recurso_nome || o.recurso}` : ''}${o.celula ? ` · célula ${o.celula_nome || o.celula}` : ''}`).join('; '),
		pedidos: peds.map((x) => `Pedido ${x.pedido}${x.item ? ` item ${x.item}` : ''}${x.quantidade !== null ? `: ${fmtQtd(x.quantidade)}` : ''}`).join('; '),
		caracteristicas: caracs.map((c) => `${c.descricao}: ${caracteristicasServico.descreverValor(c)}`).join('; '),
	};
}

/** Log de auditoria da inclusão ('I') ou alteração ('A'); antes = registroParaLog() lido antes de gravar. Nunca interrompe. */
async function auditar(req, { codigo, acao, antes = null, descricao = '', extra = {} }) {
	try {
		const depois = await registroParaLog(codigo);
		await auditoria.registrar(req, {
			tabela: 'producoes', entidade: 'Ordem de produção', registroId: codigo, acao, antes, depois: depois ? { ...depois, ...extra } : null, rotulos: ROTULOS, descricao,
		});
	} catch (erro) {
		console.error('Auditoria da ordem de produção:', erro.message || erro);
	}
}

/** Cria uma OP numa transação própria (tela e saldo), com a auditoria depois do commit. */
async function criarOrdem(entrada, { req, origem = 'tela', descricao = '', extra = {} }) {
	let resultado;
	await dbProducao.transaction(async (transaction) => {
		const plano = await montar(entrada, { req, origem, transaction });
		resultado = { ...(await criar(plano, { transaction })), plano };
	});
	await auditar(req, { codigo: resultado.codigo, acao: 'I', descricao, extra });
	return resultado;
}

/** Altera uma OP numa transação própria (tela), com a auditoria campo a campo depois do commit. */
async function alterarOrdem(codigo, entrada, { req }) {
	const antes = await registroParaLog(codigo);
	let resultado;
	await dbProducao.transaction(async (transaction) => {
		const plano = await montar(entrada, { req, origem: 'tela', codigo, transaction });
		resultado = { ...(await alterar(codigo, plano, { transaction })), plano };
	});
	await auditar(req, { codigo, acao: 'A', antes });
	return resultado;
}

// ---------------------------------------------------------------- dados para a tela

/** Saldo de estoque de cada componente no setor (só leitura, prod_setor). */
async function saldos(lista) {
	const pares = lista.filter((c) => c.produto && c.setor);
	if (!pares.length) return new Map();
	const produtos = [...new Set(pares.map((c) => c.produto))];
	const linhas = await consultar(`SELECT PRODUTO produto, SETOR setor, ESTOQUE estoque FROM ${PRI()}.prod_setor WHERE PRODUTO IN (:produtos)`, { produtos }); // estoque somente leitura
	return new Map(linhas.map((l) => [`${l.produto}:${l.setor}`, Number(l.estoque) || 0]));
}

const nomesSetores = async (codigos) => {
	const lista = [...new Set(codigos.map(Number).filter(Boolean))];
	if (!lista.length) return new Map();
	const l = await consultar(`SELECT CODIGO c, TRIM(NOME) n FROM ${PRI()}.setores WHERE CODIGO IN (:lista)`, { lista });
	return new Map(l.map((x) => [Number(x.c), x.n]));
};

/** Componentes para a tela: descrição, unidade, setor (nome), saldo no setor, custo e total. */
async function componentesParaTela(lista, indice) {
	const produtos = await lerProdutos(lista.map((c) => c.produto), indice);
	const setores = await nomesSetores(lista.map((c) => c.setor));
	const estoque = await saldos(lista);
	return lista.map((c) => {
		const p = produtos.get(Number(c.produto)) || {};
		const saldo = estoque.has(`${c.produto}:${c.setor}`) ? estoque.get(`${c.produto}:${c.setor}`) : 0;
		const custo = c.custo !== undefined ? Number(c.custo) || 0 : Number(p.custo) || 0;
		return {
			produto: Number(c.produto), descricao: p.descricao || `Produto ${c.produto}`, referencia: p.referencia || '', unidade: p.unidade || '', quantidade: arred(c.quantidade),
			setor: Number(c.setor) || 0, setor_nome: setores.get(Number(c.setor)) || '', saldo, insuficiente: Number(c.setor) > 0 && saldo < arred(c.quantidade),
			custo, total: arred(custo * arred(c.quantidade), 2),
		};
	});
}

const etapaParaTela = (et) => ({
	etapa: et.etapa, roteiro: et.roteiro, descricao: et.descricao, tempo: normalizarTempo(et.tempo) || '00:00:00', setup: normalizarTempo(et.setup) || '00:00:00',
	recurso: et.recurso, recurso_nome: et.recurso_nome || '', celula: et.celula, celula_nome: et.celula_nome || '',
	ferramenta: et.ferramenta, ferramenta_tipo: et.ferramenta_tipo || 'F', ferramenta_nome: et.ferramenta_nome || '',
});

/**
 * GET /ordens_producao/preparar?produto=&quantidade=&roteiro_id=&filial= — o que a tela precisa ao escolher o produto:
 * produto (unidade, fracionável, decimais), roteiros aplicáveis (do produto e do grupo, com o sugerido), etapas do
 * roteiro escolhido e as de todos os aplicáveis (para incluir), componentes da estrutura × quantidade (setor do roteiro,
 * saldo, custo) e os padrões (empresa, setor do produto acabado, responsável, parâmetros).
 */
async function preparar({ produto, quantidade, roteiroId, filial }, req) {
	const par = await parametros();
	const emp = await parametrosCliente.empresaDoLogin();
	const filialPadrao = Number(filial) || (emp ? Number(emp.filial) : 0);
	const [empresa] = filialPadrao ? await consultar(`SELECT DECIMAL_PROD_QTDE d FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: filialPadrao }) : [];
	const usuario = Number(req.userId) || 0;
	const [resp] = await consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :u`, { u: usuario });
	const [setorPadrao] = par.setorAcabado ? await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO = :s`, { s: par.setorAcabado }) : [];
	// Empresas ativas liberadas para o usuário (Colaboradores > Liberação de filial), para o campo Empresa
	const empresas = await consultar(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(NOME_REDUZ)) nome, DECIMAL_PROD_QTDE decimais
		FROM ${PRI()}.empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
	const padroes = {
		empresas: empresas.map((x) => ({ filial: Number(x.filial), nome: x.nome || `Empresa ${x.filial}`, decimais: x.decimais === null ? 3 : Number(x.decimais) })),
		filial: filialPadrao && (await filiais.liberada(req, filialPadrao)) ? filialPadrao : 0,
		decimais: empresa && empresa.d !== null && empresa.d !== undefined ? Number(empresa.d) : 3,
		setor_acabado: setorPadrao || null, responsavel: resp || { codigo: usuario, nome: '' },
		pode_trocar_responsavel: await helper.verificarPermissao('400.12', usuario),
		repetir_cod_producao: par.repetir, cod_prod_producao: par.codProdProducao,
	};
	const produtoId = inteiro(produto);
	if (!produtoId) return { padroes };
	const p = (await lerProdutos([produtoId], par.indice)).get(produtoId);
	if (!p) throw new ErroOrdem(404, `Produto ${produtoId} não encontrado.`);
	let roteiro = null;
	let aviso = '';
	try {
		roteiro = await roteiroServico.roteiroDoProduto(produtoId, { roteiroId: inteiro(roteiroId) });
	} catch (er) {
		if (!(er instanceof roteiroServico.ErroRoteiro)) throw er;
		aviso = er.message;
		roteiro = await roteiroServico.roteiroDoProduto(produtoId, null);
	}
	const alternativas = roteiro ? roteiro.alternativas : [];
	const etapas = await etapasAplicaveis(alternativas, null);
	const etapasRoteiro = roteiro ? [...etapas.values()].filter((et) => et.roteiro === Number(roteiro.codigo)).sort((a, b) => a.sequencia - b.sequencia || a.etapa - b.etapa) : [];
	const q = numero(quantidade) > 0 ? numero(quantidade) : 1;
	const estrutura = await consultar(`SELECT SUBPRODUTO subproduto, QUANTIDADE quantidade FROM ${PUB()}.com_prod WHERE PRODUTO = :p ORDER BY SEQ, CODIGO`, { p: produtoId });
	const setor = roteiro ? Number(roteiro.setor) || 0 : 0;
	const componentes = await componentesParaTela(escalarEstrutura(estrutura, q).map((c) => ({ ...c, setor })), par.indice);
	const datas = calcularDatas(new Date(), etapasRoteiro);
	const roteiroTela = (r) => ({ codigo: Number(r.codigo), numero: Number(r.numero), origem: r.origem, padrao: !!r.padrao, grupo: r.grupo ? r.grupo.nome : '', setor: Number(r.setor) || 0, setor_nome: r.setor_nome || '', etapas: r.etapas, tempo_total: r.tempo_total });
	return {
		padroes,
		produto: {
			codigo: p.codigo, descricao: p.descricao, referencia: p.referencia || '', unidade: p.unidade || '', fracionavel: p.fracionavel !== 'N', grupo: p.grupo_nome || '',
			aplicacao: p.aplicacao, serie: p.serie === 'S', ativo: p.ativo !== 'N', tem_estrutura: estrutura.length > 0,
			estrutura: estrutura.map((c) => ({ produto: Number(c.subproduto), quantidade: Number(c.quantidade) })),
		},
		roteiro: roteiro ? roteiroTela(roteiro) : null,
		roteiros: alternativas.map(roteiroTela),
		aviso_roteiro: aviso || (roteiro ? '' : `O produto não tem roteiro de produção (nem o grupo dele). Cadastre em PPCP > Cadastros > Roteiros de produção.`),
		etapas: etapasRoteiro.map(etapaParaTela),
		etapas_disponiveis: [...etapas.values()].map((et) => ({ ...etapaParaTela(et), roteiro_numero: (alternativas.find((a) => Number(a.codigo) === et.roteiro) || {}).numero, roteiro_origem: (alternativas.find((a) => Number(a.codigo) === et.roteiro) || {}).origem })),
		componentes,
		caracteristicas: await caracteristicasServico.doProduto(produtoId),
		previsao: datas.previsao,
	};
}

/**
 * GET /ordens_producao/componentes_info?itens=140:1:2,141:2:0.5 — descrição, unidade, setor, saldo no setor e custo de
 * componentes (produto:setor:quantidade), para a tela ao incluir um componente ou trocar o setor. Só leitura.
 */
async function componentesInfo(itens) {
	const lista = String(itens || '').split(',').slice(0, 200).map((t) => t.split(':')).map(([p, s, q]) => ({ produto: inteiro(p), setor: Number(s) || 0, quantidade: numero(q) || 0 }))
		.filter((c) => c.produto);
	if (!lista.length) return [];
	const par = await parametros();
	return componentesParaTela(lista, par.indice);
}

/**
 * GET /ordens_producao/busca_etapas?produto=&texto= — etapas dos roteiros que valem para o produto (do produto e do
 * grupo), para "Incluir etapa" na ordem (como o desktop, que aceita etapa de outro roteiro). Formato do modal de busca.
 */
async function buscarEtapas(q) {
	const produto = inteiro(q.produto);
	if (!produto) return { total: 0, data: [] };
	const r = await roteiroServico.roteiroDoProduto(produto, null);
	const alternativas = r ? r.alternativas : [];
	const etapas = [...(await etapasAplicaveis(alternativas, null)).values()];
	const t = String(q.texto || '').trim().toLowerCase();
	const filtradas = etapas.filter((e) => !t || e.descricao.toLowerCase().includes(t) || String(e.etapa) === t || (e.recurso_nome || '').toLowerCase().includes(t) || (e.celula_nome || '').toLowerCase().includes(t))
		.map((e) => {
			const rot = alternativas.find((a) => Number(a.codigo) === e.roteiro) || {};
			return { ...etapaParaTela(e), sequencia: e.sequencia, roteiro_numero: rot.numero, roteiro_origem: rot.origem, roteiro_grupo: rot.grupo ? rot.grupo.nome : '' };
		})
		.sort((a, b) => (a.roteiro_origem === b.roteiro_origem ? 0 : a.roteiro_origem === 'produto' ? -1 : 1) || a.roteiro_numero - b.roteiro_numero || a.sequencia - b.sequencia);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
	return { total: filtradas.length, data: filtradas.slice(offset, offset + limit) };
}

/** GET /ordens_producao/:id/edicao — a OP completa para editar ou duplicar (visibilidade conferida no controller). */
async function edicao(id) {
	const atual = await lerAtual(id);
	if (!atual) return null;
	const par = await parametros();
	const [extra] = await consultar(`SELECT (SELECT TRIM(s.NOME) FROM ${PRI()}.setores s WHERE s.CODIGO = p.SETOR_PRODUTO_ACABADO_ID) setor_nome,
			(SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = p.PRODUCAO_USUARIO_ID) responsavel_nome
		FROM producoes p WHERE p.CODIGO = :id`, { id });
	const pedidos = await consultar(`SELECT pp.PEDIDO pedido, pp.ITEM item, pp.QUANTIDADE quantidade, NULLIF(o.ID_INTERNA, '') numero, TRIM(o.SITUACAO) situacao, o.TIPO tipo,
			COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente, IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), NULL) data,
			(SELECT po.QUANTIDADE FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO = pp.PEDIDO AND po.SEQUENCIA = pp.ITEM LIMIT 1) quantidade_item
		FROM ped_prod pp LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
		WHERE pp.PRODUCAO = :id AND pp.PEDIDO > 0 ORDER BY pp.PEDIDO, pp.ITEM`, { id });
	const [r] = await consultar('SELECT MAX(OPERACAO) r FROM operacao_producao WHERE PRODUCAO = :id AND OPERACAO > 0', { id });
	return {
		codigo: Number(atual.codigo), produto: Number(atual.produto), quantidade: atual.quantidade, situacao: atual.situacao, filial: Number(atual.filial),
		cod_producao: atual.codProducao, inicio: atual.inicio, previsao: atual.previsao, setor_acabado: atual.setorAcabado, setor_acabado_nome: extra ? extra.setor_nome || '' : '',
		responsavel: atual.responsavel, responsavel_nome: extra ? extra.responsavel_nome || '' : '', lote: atual.lote, observacoes: atual.observacoes, urgente: atual.urgente,
		lote_producao: atual.lote_producao || null, roteiro_id: Number(r && r.r) || 0, travas: atual.travas,
		componentes: await componentesParaTela(atual.componentesLista, par.indice),
		caracteristicas: await caracteristicasServico.daOrdem(id),
		operacoes: atual.operacoesLista.map((o) => ({
			id: o.id, etapa: o.etapa, roteiro: o.roteiro, descricao: o.descricao, tempo: o.tempo, setup: o.setup, recurso: o.recurso, recurso_nome: o.recurso_nome || '',
			celula: o.celula, celula_nome: o.celula_nome || '', ferramenta: o.ferramenta, ferramenta_tipo: o.ferramenta_tipo || 'F', ferramenta_nome: o.ferramenta_nome || '',
			data_inicio: o.data_inicio, data_fim: o.data_fim, situacao: o.situacao, apontada: o.apontada,
		})),
		pedidos: pedidos.map((x) => ({ ...x, item: x.item === null || Number(x.item) === 0 ? null : Number(x.item), quantidade: x.quantidade === null ? null : arred(x.quantidade), quantidade_item: x.quantidade_item === null ? null : arred(x.quantidade_item) })),
	};
}

/**
 * GET /ordens_producao/busca_pedidos?produto=&texto=&filial=&codigo= — pedidos e ordens de serviço que podem entrar na
 * OP: situação aceita, das empresas liberadas (e da empresa da OP, quando informada), com o produto; cada um com os itens
 * do produto (sequência, quantidade, ambiente, contato) e quanto do item já está em outras OPs (só informação, dec. 15).
 */
async function buscarPedidos(q, req) {
	const produto = inteiro(q.produto);
	if (!produto) return { total: 0, data: [] };
	const t = String(q.texto || '').trim().slice(0, 60);
	const filial = inteiro(q.filial);
	const codigoOp = inteiro(q.codigo);
	const cond = `FROM ${PRI()}.cad_orca o LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = o.CLIENTE
		WHERE ((o.TIPO <> '3' AND o.SITUACAO IN (:sitPed)) OR (o.TIPO = '3' AND o.SITUACAO IN (:sitOs)))
			AND EXISTS (SELECT 1 FROM ${PRI()}.pro_orca po WHERE po.ORCAMENTO = o.CODIGO AND po.PRODUTO = :produto)
			${filial ? 'AND o.FILIAL = :filial' : ''} ${await filiais.condicao(req, 'o.FILIAL')}
			AND (:texto = '' OR o.CODIGO = :numero OR o.ID_INTERNA LIKE :like OR c.NOME LIKE :like OR c.APELIDO LIKE :like)`;
	const repl = { sitPed: SITUACOES_PEDIDO, sitOs: SITUACOES_OS, produto, filial, texto: t, like: `%${t}%`, numero: /^\d+$/.test(t) ? Number(t) : -1 };
	const limit = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 50);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const [[tot], linhas] = await Promise.all([
		consultar(`SELECT COUNT(*) total ${cond}`, repl),
		consultar(`SELECT o.CODIGO pedido, NULLIF(TRIM(o.ID_INTERNA), '') numero, o.TIPO tipo, TRIM(o.SITUACAO) situacao, o.FILIAL filial,
				COALESCE(NULLIF(TRIM(c.APELIDO), ''), TRIM(c.NOME)) cliente, TRIM(c.NOME) cliente_razao,
				IF(o.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(o.DATA_PEDIDO, '%Y-%m-%d'), NULL) data,
				IF(o.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(o.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao_entrega
			${cond} ORDER BY o.CODIGO DESC LIMIT ${limit} OFFSET ${offset}`, repl),
	]);
	const codigos = linhas.map((l) => l.pedido);
	const itens = codigos.length ? await consultar(`SELECT po.ORCAMENTO pedido, po.SEQUENCIA sequencia, po.QUANTIDADE quantidade, TRIM(a.DESCRICAO) ambiente, po.AMBIENTE ambiente_id,
			TRIM(cc.NOME) contato, po.CONTATO_ID contato_id,
			(SELECT COALESCE(SUM(pp.QUANTIDADE), 0) FROM ped_prod pp WHERE pp.PEDIDO = po.ORCAMENTO AND pp.ITEM = po.SEQUENCIA AND pp.PRODUCAO <> :codigoOp) em_outras_ops,
			(SELECT COUNT(DISTINCT pp.PRODUCAO) FROM ped_prod pp WHERE pp.PEDIDO = po.ORCAMENTO AND pp.ITEM = po.SEQUENCIA AND pp.PRODUCAO <> :codigoOp) ops
		FROM ${PRI()}.pro_orca po LEFT JOIN ${PUB()}.ambientes a ON a.CODIGO = po.AMBIENTE LEFT JOIN ${PUB()}.cli_cont cc ON cc.CODIGO = po.CONTATO_ID
		WHERE po.ORCAMENTO IN (:codigos) AND po.PRODUTO = :produto ORDER BY po.ORCAMENTO, po.SEQUENCIA`, { codigos, produto, codigoOp }) : [];
	return {
		total: Number(tot.total) || 0,
		data: linhas.map((l) => ({
			...l, situacao_nome: NOMES_SITUACAO_PEDIDO[l.situacao] || l.situacao,
			itens: itens.filter((i) => Number(i.pedido) === Number(l.pedido)).map((i) => ({ ...i, quantidade: arred(i.quantidade), em_outras_ops: arred(i.em_outras_ops), ops: Number(i.ops) || 0 })),
		})),
	};
}

module.exports = {
	ErroOrdem, SITUACOES_PEDIDO, SITUACOES_OS, situacaoAceita,
	normalizarEntrada, validar, calcularDatas, normalizarTempo, normalizarCodigoProducao, escalarEstrutura, lerDataHora, formatarDataHora,
	carregar, montar, criar, alterar, auditar, registroParaLog, criarOrdem, alterarOrdem, preparar, edicao, buscarPedidos, buscarEtapas, componentesInfo, lerAtual, produtoNaEstrutura,
};
