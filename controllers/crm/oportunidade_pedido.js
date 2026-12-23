const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { rtfParaTexto, ehRtf } = require('../../utils/rtf_texto');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const regras = require('./oportunidade_regras');
const gravacao = require('../vendas/pedido_venda_gravacao');
const { PERMISSAO: PERMISSAO_VENDA, semPermissao: semPermissaoVenda } = require('../vendas/pedido_venda').interno;

/*
 * CRM e BI > Oportunidades: "Gerar orçamento", "Gerar O.S." e "Gerar contrato" (Etapa 3b das oportunidades; no desktop,
 * u_consultaoportunidade.pas GerarPedidoContrato + u_dm_oportunidade.pas GravarOrcamento).
 *
 *   POST /crm_oportunidade/:id/gerar { tipo: 1 | 3 | 4 }   1 orçamento, 3 ordem de serviço, 4 contrato
 *
 * Cria o registro EM ABERTO pela gravação única do formulário de Vendas (pedido_venda_gravacao.criarPedido: as mesmas
 * conferências, preço, impostos, vendedores e auditoria do POST /pedidos_venda), numa transação só com a nota
 * automática na oportunidade. O desktop gravava cad_orca/pro_orca/ser_orca/vend_orca direto e abria o cadastro do
 * orçamento para o usuário completar; aqui o registro já sai conferido e a tela abre a edição dele (sales/details/:id).
 *
 * Regras:
 *   - exige 190.01 (consultar a oportunidade) e 017.05 (incluir orçamento/O.S./contrato) — 403 com o caminho;
 *   - oportunidade inexistente ou de estratégia de empresa não liberada ao usuário: 404;
 *   - parâmetro MULTIPLOS_PEDIDOS_OPORTUNIDADE = 'N' e já existe registro de venda com CRM = id: 409 com os números
 *     (conferido de novo dentro da transação, com a oportunidade travada);
 *   - oportunidade sem produto e sem serviço: 422;
 *   - empresa = a da estratégia (LIG_ID_EMPRESA); sem ela, a empresa do login se liberada ao usuário, senão a primeira
 *     liberada. Vendedor = colaborador da oportunidade (o responsável não entra como 2º vendedor, decisão da etapa:
 *     vend_orca segue a regra automática da gravação). Setor = o do vendedor (cadastro, senão o padrão dos setores do
 *     vendedor, senão o Setor do Estoque Padrão Pedidos da empresa), como o formulário; tipo de pedido e centro de
 *     custo do vendedor quando houver. Observações = descrição; Observações 2 = observação da oportunidade.
 *     CRM = id, evento = o da oportunidade, mídia e campanha = as do evento (crm_eventos), como o desktop.
 *   - produtos com produto, unidade (sigla e item de unid_prod), quantidade, unitário, desconto e tabela do item;
 *     serviços com quantidade 1, unitário e desconto. As regras de preço da gravação valem (017.61, 017.36, 017.14):
 *     se barrar, a resposta é o 422 dela e nada é criado.
 *   - contrato: a vigência é obrigatória na gravação; sai com início hoje, fim em 12 meses, mensal, vencimento no dia de
 *     hoje (até 28) — o usuário ajusta na edição antes de finalizar.
 *   - a fase da oportunidade não muda.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const CAMINHO_CRM = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; 190 - CRM Lista de Oportunidades';
const TIPOS = {
	1: { nome: 'orçamento', artigo: 'o', acao: 'gerar orçamentos' },
	3: { nome: 'ordem de serviço', artigo: 'a', acao: 'gerar ordens de serviço' },
	4: { nome: 'contrato', artigo: 'o', acao: 'gerar contratos' },
};
// Artigo + nome de cada tipo de cad_orca (oportunidade_regras.TIPOS_PEDIDO) para a mensagem do 409
const ARTIGO_PEDIDO = { 1: 'o orçamento', 2: 'o pedido', 3: 'a O.S.', 4: 'o contrato' };
const REGISTRO_DESKTOP = 'REGISTRO DE OPORTUNIDADE';

const texto = (v) => String(v ?? '').trim();
const memo = (v) => (ehRtf(v) ? rtfParaTexto(v) : String(v || '')).trim();
const doisDigitos = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;

/** Oportunidade com o que o pedido precisa; null se não existe ou é de empresa não liberada (como a leitura da tela). */
async function lerOportunidade(req, id, transaction) {
	const condicao = await filiais.condicao(req, 'est.LIG_ID_EMPRESA');
	const [o] = await consultar(`
		SELECT o.ID_OPORTUNIDADE codigo, o.DESCRICAO descricao, o.OBSERVACAO observacao, o.LIG_ID_PESSOA cliente,
		       o.LIG_ID_COLABORADOR colaborador, COALESCE(o.LIG_ID_EVENTO, 0) evento, COALESCE(est.LIG_ID_EMPRESA, 0) empresa,
		       COALESCE(ev.id_midia, 0) midia, COALESCE(ev.id_campanha, 0) campanha
		  FROM ${PRI}.crm_oportunidade o
		  LEFT JOIN ${PRI}.crm_estrategia est ON est.ID_ESTRATEGIA = o.LIG_ID_ESTRATEGIA
		  LEFT JOIN ${PRI}.crm_eventos ev ON ev.id = o.LIG_ID_EVENTO AND o.LIG_ID_EVENTO > 0
		 WHERE o.ID_OPORTUNIDADE = :id${condicao ? ` AND (est.ID_ESTRATEGIA IS NULL OR (1 = 1${condicao}))` : ''}`,
	{ id: Number(id) || 0 }, transaction);
	return o || null;
}

function itensDa(id) {
	return Promise.all([
		consultar(`SELECT p.ID_REGISTRO registro, p.LIG_ID_PRODUTO produto, COALESCE(p.LIG_ID_TABELAPRECO, 0) tabela, TRIM(u.SIGLA) sigla, u.ITEM item_unid,
				p.QUANTIDADE quantidade, p.VALOR_UNITARIO unitario, p.VALOR_DESCONTO desconto
			FROM ${PRI}.crm_oportunidade_produto p
			LEFT JOIN ${PUB}.unid_prod u ON u.CODIGO = p.LIG_ID_UNIDMEDIDA AND u.PRODUTO = p.LIG_ID_PRODUTO
			WHERE p.LIG_ID_OPORTUNIDADE = :id ORDER BY p.ID_REGISTRO`, { id }),
		consultar(`SELECT s.ID_REGISTRO registro, s.LIG_ID_SERVICO servico, s.VALOR_UNITARIO unitario, s.VALOR_DESCONTO desconto
			FROM ${PRI}.crm_oportunidade_servico s WHERE s.LIG_ID_OPORTUNIDADE = :id ORDER BY s.ID_REGISTRO`, { id }),
	]);
}

/** Empresa do registro: a da estratégia; sem ela, a do login (se liberada) ou a primeira liberada ao usuário. */
async function empresaDoPedido(req, op) {
	if (Number(op.empresa) > 0) return Number(op.empresa);
	const login = await empresaDoLogin().catch(() => null);
	if (login && Number(login.filial) > 0 && await filiais.liberada(req, login.filial)) return Number(login.filial);
	const lista = await filiais.permitidas(req);
	if (lista && lista.length) return Math.min(...lista);
	return login ? Number(login.filial) || 0 : 0;
}

/**
 * Setor, tipo de pedido e centro de custo do vendedor, como o formulário (sales_modules/vendedor.js): setor do cadastro
 * do vendedor; sem ele, o marcado como padrão nos setores do vendedor; sem nenhum, o Setor do Estoque Padrão Pedidos da
 * empresa (services/vendas/setor_pedido.js).
 */
async function padroesDoVendedor(vendedor, filial) {
	const [v] = await consultar(`SELECT COALESCE(SETOR, 0) setor, COALESCE(TIPO_PEDIDO, 0) tipo_pedido, COALESCE(DEPART, 0) depart
		FROM ${PUB}.cad_vend WHERE CODIGO = :vendedor`, { vendedor });
	let setor = v ? Number(v.setor) || 0 : 0;
	if (!setor) {
		const padroes = await consultar(`SELECT COD_SETOR s FROM ${PUB}.setores_vendedor WHERE VENDEDOR = :vendedor AND PADRAO = 'S' ORDER BY CODIGO`, { vendedor }).catch(() => []);
		if (padroes.length) setor = Number(padroes[padroes.length - 1].s) || 0;
	}
	if (!setor && filial) {
		const r = await require('../../services/vendas/setor_pedido').daEmpresa(filial).catch(() => null);
		if (r && r.setor_padrao_pedido) setor = Number(r.setor_padrao_pedido.codigo) || 0;
	}
	return { setor, tipoPedido: v ? Number(v.tipo_pedido) || 0 : 0, depart: v ? Number(v.depart) || 0 : 0 };
}

/** Vigência inicial do contrato gerado (a gravação exige): hoje + 12 meses, mensal, vencimento no dia de hoje (até 28). */
function vigenciaPadrao(hoje = new Date()) {
	const fim = new Date(hoje.getFullYear() + 1, hoje.getMonth(), hoje.getDate() - 1);
	return { inicio_vigencia: iso(hoje), fim_vigencia: iso(fim), periodicidade: 'M', dia_vencimento: Math.min(hoje.getDate(), 28) };
}

/** Corpo do POST /pedidos_venda a partir da oportunidade. */
function montarCorpo({ op, tipo, filial, padroes, produtos, servicos, hoje }) {
	const tabelas = [...new Set(produtos.map((p) => Number(p.tabela) || 0))];
	return {
		tipo: String(tipo),
		filial_id: filial, cliente_id: Number(op.cliente) || 0, vendedor_id: Number(op.colaborador) || 0, setor_id: padroes.setor,
		...(padroes.tipoPedido ? { tipo_pedido_id: padroes.tipoPedido } : {}),
		...(padroes.depart ? { centro_custo_id: padroes.depart } : {}),
		// Todos os produtos na mesma tabela: ela vai para o orçamento (outra que não a padrão exige 017.36, como na tela)
		...(tabelas.length === 1 && tabelas[0] > 0 ? { tabela_id: tabelas[0] } : {}),
		observacoes: memo(op.descricao), observacoes2: memo(op.observacao),
		crm: Number(op.codigo), evento: Number(op.evento) || 0, midia: Number(op.midia) || 0, campanha: Number(op.campanha) || 0,
		produtos: produtos.map((p, i) => ({
			sequencia: i + 1, produto: Number(p.produto), quantidade: Number(p.quantidade), unitario: Number(p.unitario), desconto: Number(p.desconto) || 0,
			...(Number(p.tabela) > 0 ? { tabela: Number(p.tabela) } : {}),
			...(texto(p.sigla) ? { unidade: texto(p.sigla) } : {}), ...(Number(p.item_unid) > 0 ? { item_unid: Number(p.item_unid) } : {}),
		})),
		servicos: servicos.map((s, i) => ({ sequencia: i + 1, servico: Number(s.servico), quantidade: 1, unitario: Number(s.unitario), desconto: Number(s.desconto) || 0 })),
		...(String(tipo) === '4' ? vigenciaPadrao(hoje) : {}),
	};
}

/** Mensagem do 409 (MULTIPLOS_PEDIDOS_OPORTUNIDADE = 'N'). */
function mensagemJaGerou(lista) {
	const itens = lista.map((p) => `${ARTIGO_PEDIDO[p.tipo] || 'o orçamento'} nº ${p.codigo}`);
	const texto = itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : itens[0];
	return `Esta oportunidade já gerou ${texto}.<br><br><small>Só um orçamento/pedido por oportunidade: o parâmetro "Permitir mais de um pedido por oportunidade" está como Não em Parâmetros &gt; Parâmetros do sistema &gt; CRM: estratégias, leads e oportunidades.</small>`;
}

/** Nota automática na oportunidade (REGISTRO = 'True', como as do desktop); o autor precisa estar em cad_vend. */
async function registrarNota(req, opId, mensagem, transaction) {
	const usuario = Number(req.userId) || 0;
	if (!usuario) return;
	const [u] = await consultar(`SELECT CODIGO FROM ${PUB}.cad_vend WHERE CODIGO = :usuario`, { usuario }, transaction);
	if (!u) return;
	await executar(`INSERT INTO ${PRI}.crm_oportunidade_auditoria (LIG_ID_OPORTUNIDADE, LIG_ID_USUARIO, REGISTRO, STATUS, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
		VALUES (:op, :usuario, 'True', :status, :mensagem, CURDATE(), CURTIME())`, { op: opId, usuario, status: REGISTRO_DESKTOP, mensagem }, transaction);
}

/** POST /crm_oportunidade/:id/gerar — { tipo: 1 | 3 | 4 }. */
async function gerar(req, res) {
	try {
		const tipo = Number((req.body || {}).tipo) || 1;
		const t = TIPOS[tipo];
		if (!t) return res.status(422).json({ message: 'Escolha o que gerar: 1 (orçamento), 3 (ordem de serviço) ou 4 (contrato).', erros: ['Tipo inválido.'] });
		if (!(await helper.verificarPermissao('190.01', req.userId))) {
			return res.status(403).json({ message: `Você não tem permissão para consultar oportunidades.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_CRM} &gt; Marcar Consultar (190.01)</small>` });
		}
		if (!(await helper.verificarPermissao(PERMISSAO_VENDA.novo.codigo, req.userId))) {
			return semPermissaoVenda(res, `${t.acao} a partir da oportunidade`, PERMISSAO_VENDA.novo);
		}
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const op = id ? await lerOportunidade(req, id) : null;
		if (!op) return res.status(404).json({ message: 'Oportunidade não encontrada.' });

		const { multiplos } = await regras.parametros();
		if (multiplos === 'N') {
			const lista = await regras.pedidos(op.codigo);
			if (lista.length) return res.status(409).json({ codigo: 'ja_gerou', message: mensagemJaGerou(lista), pedidos: lista });
		}
		const [produtos, servicos] = await itensDa(op.codigo);
		if (!produtos.length && !servicos.length) {
			const msg = 'A oportunidade não tem produtos nem serviços: inclua ao menos um antes de gerar.';
			return res.status(422).json({ message: msg, erros: [msg] });
		}

		const filial = await empresaDoPedido(req, op);
		const padroes = await padroesDoVendedor(Number(op.colaborador) || 0, filial);
		const corpo = montarCorpo({ op, tipo, filial, padroes, produtos, servicos, hoje: new Date() });
		// Confirmação do supervisor (itens sem estoque): a tela pergunta e manda de novo (controllers/vendas/pedido_venda_travas.js)
		if (Array.isArray((req.body || {}).confirmacoes)) corpo.confirmacoes = req.body.confirmacoes;
		let rotulo = '';
		const r = await gravacao.criarPedido(req, corpo, {
			unidadeLivre: true,
			// Com o parâmetro que permite um só pedido: trava a oportunidade e confere de novo (dois cliques ao mesmo tempo)
			antesDeGravar: async (transaction) => {
				await consultar(`SELECT ID_OPORTUNIDADE FROM ${PRI}.crm_oportunidade WHERE ID_OPORTUNIDADE = :id FOR UPDATE`, { id: op.codigo }, transaction);
				if ((await regras.parametros(transaction)).multiplos !== 'N') return;
				const lista = await regras.pedidos(op.codigo, transaction);
				if (lista.length) throw Object.assign(new Error('ja_gerou'), { resposta: { status: 409, corpo: { codigo: 'ja_gerou', message: mensagemJaGerou(lista), pedidos: lista } } });
			},
			depoisDeGravar: async (transaction, codigo) => {
				rotulo = `${t.nome[0].toUpperCase()}${t.nome.slice(1)} nº ${codigo}`;
				await registrarNota(req, op.codigo, `Gerou ${t.artigo} ${t.nome} nº ${codigo}.`, transaction);
			},
		});
		if (r.status !== 201) return res.status(r.status).json(r.corpo);
		const codigo = Number(r.corpo.codigo);
		await auditoria.registrar(req, {
			tabela: 'crm_oportunidade', entidade: 'Oportunidade', registroId: op.codigo, acao: 'A',
			rotulos: { pedido_gerado: 'Pedido gerado' }, antes: { pedido_gerado: '' }, depois: { pedido_gerado: rotulo },
			descricao: `${memo(op.descricao).slice(0, 200)} — gerou ${t.artigo} ${t.nome} nº ${codigo}`,
		});
		res.status(201).json({
			codigo, tipo, url: `sales/details/${codigo}`,
			message: `${rotulo} gerad${t.artigo} a partir da oportunidade ${op.codigo}, em aberto.${r.corpo.aviso ? ` ${r.corpo.aviso}` : ''}`,
			...(r.corpo.aviso ? { aviso: r.corpo.aviso } : {}), avisos_impostos: r.corpo.avisos_impostos || [],
		});
	} catch (erro) {
		console.error('Erro ao gerar o pedido da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao gerar a partir da oportunidade. Nada foi gravado.' });
	}
}

module.exports = { gerar, interno: { montarCorpo, vigenciaPadrao, mensagemJaGerou, empresaDoPedido, padroesDoVendedor } };
