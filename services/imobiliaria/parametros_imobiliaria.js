const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Imobiliária > Parâmetros gerais (SAX desktop: IMOBILIARIA/forms_cadastro/u_cadastroParametrosImobiliaria.pas e o
 * módulo de dados CONTABIL/data_module/u_dm_paramcontabilimobiliaria.pas — versão do develop corrigida no commit
 * f98b38220). Só regras, sem HTTP.
 *
 * Uma configuração por empresa (principal.contabil_param_imobiliaria, LIG_ID_FILIAL), com:
 *   - os serviços padrão (cad_serv) que as rotinas da imobiliária usam ao gerar ordens, títulos e repasses;
 *   - as contas contábeis (plano_contabil.CODIGO) de débito e crédito de cada lançamento automático;
 *   - as opções do faturamento e do repasse;
 *   - os históricos contábeis por serviço e operação (contabil_param_imobiliaria_historico: B = baixa, P = provisão);
 *   - os serviços extras com as contas de débito e crédito (contabil_param_imobiliaria_extras).
 * A empresa sem parâmetros é incluída na primeira gravação; as listas são regravadas inteiras numa transação (o
 * desktop aplica as inclusões e exclusões da lista no mesmo ApplyUpdates). Campos da tabela que a tela do desktop não
 * mostra (provisões e receitas antigas, datas da exportação) ficam como estão.
 */

class ErroParametros extends Error {
	/** tipo: 'invalido' | 'nao_encontrado' */
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const consultar = (sql, replacements = {}, opcoes = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });
const n = (v) => Number(v) || 0;
const t = (v) => (v === undefined || v === null ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : String(v)).trim();
const inteiro = (v) => { const x = Number(v); return Number.isInteger(x) && x >= 0 ? x : null; };
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const hoje = () => new Date().toLocaleDateString('sv-SE');

/** Serviços padrão: chave da API → coluna, rótulo e para que serve (comentários da tabela e uso nas rotinas). */
const SERVICOS = {
	locacao: { coluna: 'IMOBILIARIA_COD_LOCACAO', rotulo: 'Serviço de locação', ajuda: 'Serviço das parcelas do aluguel nas ordens de faturamento de aluguel.' },
	taxa: { coluna: 'IMOBILIARIA_COD_TAXAADM', rotulo: 'Serviço da taxa de administração', ajuda: 'Serviço da taxa de administração cobrada do proprietário no repasse.' },
	repasse: { coluna: 'IMOBILIARIA_COD_REPASSE', rotulo: 'Serviço do repasse líquido', ajuda: 'Serviço do valor repassado ao proprietário (aluguel menos taxa, I.R. e descontos).' },
	repasse_bruto: { coluna: 'IMOBILIARIA_REPASSE_BRUTO', rotulo: 'Serviço do repasse bruto', ajuda: 'Serviço do repasse bruto (aluguel menos I.R.), usado na contabilização do repasse.' },
	ir_locatario: { coluna: 'IMOBILIARIA_COD_IRRF', rotulo: 'Serviço do I.R. do locatário', ajuda: 'Serviço do imposto de renda retido na fonte pelo locatário (pessoa jurídica).' },
	ir_proprietario: { coluna: 'IMOBILIARIA_COD_IR_PROPRIETARIO', rotulo: 'Serviço do I.R. do proprietário', ajuda: 'Serviço do imposto de renda descontado do proprietário no repasse.' },
	faturamento_loja: { coluna: 'IMOBILIARIA_COD_FATURLOJA', rotulo: 'Serviço do faturamento de loja', ajuda: 'Serviço do aluguel percentual sobre o faturamento da loja.' },
	res_sperata: { coluna: 'IMOBILIARIA_RES_SPERATA', rotulo: 'Serviço da res sperata', ajuda: 'Serviço da res sperata (luvas) cobrada na locação.' },
};

/** Contas contábeis, nos grupos do desktop (abas Locação, Taxa, Repasse, Faturamento de loja e Res sperata). */
const GRUPOS_CONTAS = [
	{ chave: 'aluguel_propria', servico: 'locacao', titulo: 'Aluguel — loja própria', descricao: 'Lançamento contábil do recebimento de aluguéis (baixa do contas a receber).',
		debito: ['ID_RECEB_ALUGUEL_LOJA_PROP_DEBITO', 'Debitar (aluguel)'], credito: ['ID_RECEB_ALUGUEL_LOJA_PROP_CREDITO', 'Creditar'] },
	{ chave: 'aluguel_administrada', servico: 'locacao', titulo: 'Aluguel — loja administrada', descricao: 'Lançamento contábil do recebimento do aluguel (baixa do contas a receber).',
		debito: ['ID_RECEB_ALUGUEL_LOJA_ADM_DEBITO', 'Debitar (conta fixa)'], credito: ['ID_RECEB_ALUGUEL_LOJA_ADM_CREDITO', 'Creditar (conta personalizada na locação)'] },
	{ chave: 'taxa', servico: 'taxa', titulo: 'Taxa de administração', descricao: 'Lançamento contábil da baixa da taxa administrativa (baixa do contas a pagar).',
		debito: ['ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_DEBITO', 'Debitar'], credito: ['ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_CREDITO', 'Creditar'] },
	{ chave: 'repasse_liquido', servico: 'repasse', titulo: 'Repasse líquido', descricao: 'Lançamento contábil do repasse líquido do aluguel (baixa do contas a pagar).',
		debito: ['ID_REPASSE_ALUGUEL_LOJA_ADM_DEBITO', 'Debitar (conta fixa)'], credito: ['ID_REPASSE_ALUGUEL_LOJA_ADM_CREDITO', 'Creditar (conta personalizada na locação)'] },
	{ chave: 'repasse_bruto', servico: 'repasse_bruto', titulo: 'Repasse bruto', descricao: 'Lançamento contábil do repasse bruto do aluguel (baixa do contas a pagar).',
		debito: ['ID_REPASSE_BRUTO_DEBITO', 'Debitar (conta personalizada)'], credito: ['ID_REPASSE_BRUTO_CREDITO', 'Creditar (conta fixa)'] },
	{ chave: 'faturamento_loja', servico: 'faturamento_loja', titulo: 'Faturamento de loja', descricao: 'Lançamento contábil do recebimento do faturamento de loja (baixa do contas a receber). Quando o faturamento é repassado ao proprietário, a conta de crédito é a da locação.',
		debito: ['ID_FATURLOJA_DEBITO', 'Debitar (conta fixa)'], credito: ['ID_FATLOJA_CREDITO_REPASSAR_NAO', 'Creditar (quando não repassa ao proprietário)'] },
	{ chave: 'res_sperata_propria', servico: 'res_sperata', titulo: 'Res sperata — loja própria', descricao: 'Lançamento contábil do recebimento da res sperata (baixa do contas a receber).',
		debito: ['ID_RESSPERATA_DEBITO_PROPRIA', 'Debitar'], credito: ['ID_RESSPERATA_CREDITO_PROPRIA', 'Creditar'] },
	{ chave: 'res_sperata_administrada', servico: 'res_sperata', titulo: 'Res sperata — loja administrada', descricao: 'Lançamento contábil do recebimento da res sperata (baixa do contas a receber).',
		debito: ['ID_RESSPERATA_DEBITO_ADM', 'Debitar (conta fixa)'], credito: ['ID_RESSPERATA_CREDITO_ADM', 'Creditar (conta personalizada)'] },
];
const CONTAS = Object.fromEntries(GRUPOS_CONTAS.flatMap((g) => [
	[`${g.chave}_debito`, { coluna: g.debito[0], rotulo: `${g.titulo}: ${g.debito[1]}` }],
	[`${g.chave}_credito`, { coluna: g.credito[0], rotulo: `${g.titulo}: ${g.credito[1]}` }],
]));

/** Opções (S/N), com onde cada uma age (levantado no fonte do desktop e nas rotinas do SAX Web). */
const OPCOES = {
	considerar_tiprece_parcelas: {
		coluna: 'CONSIDERAR_TIPRECE_PARCELAS', rotulo: 'Considerar o tipo de recebimento das parcelas do contrato',
		ajuda: 'Na ordem de faturamento de aluguel, os títulos a receber das parcelas são gerados com o tipo de recebimento cadastrado nas parcelas do contrato de locação. Desmarcado, usam o tipo de recebimento escolhido na ordem. Ao abrir uma ordem nova com a opção marcada, a tela avisa para conferir o tipo nas parcelas.',
	},
	repasse_com_juros: {
		coluna: 'REPASSE_COM_JUROS', rotulo: 'Repassar juros',
		ajuda: 'Na ordem de repasse, os juros pagos pelo locatário entram no aluguel repassado ao proprietário (divididos pela cota de cada proprietário), e a taxa de administração é calculada sobre esse valor.',
	},
	repasse_com_multa: {
		coluna: 'REPASSE_COM_MULTA', rotulo: 'Repassar multas',
		ajuda: 'Na ordem de repasse, a multa paga pelo locatário entra no aluguel repassado ao proprietário (dividida pela cota de cada proprietário), e a taxa de administração é calculada sobre esse valor.',
	},
	repasse_sem_taxa: {
		coluna: 'REPASSE_SEM_TAXA', rotulo: 'Permitir repasse sem taxa administrativa',
		ajuda: 'Na ordem de repasse, o proprietário com percentual de taxa administrativa zerado no contrato de administração (ou na taxa do 13º) é repassado sem taxa. Desmarcado, ele fica fora do repasse, com um aviso.',
	},
};

const OPERACOES = { B: 'Baixa', P: 'Provisão' };

/* ---------------------------------------------------------------------------------------------------------------
 * Leitura
 * ------------------------------------------------------------------------------------------------------------- */

/** A empresa, se existe e é liberada ao usuário; ErroParametros 'nao_encontrado' (404) se não. */
async function empresa(filial, acesso = {}) {
	const codigo = inteiro(filial);
	if (!codigo || (Array.isArray(acesso.filiais) && !acesso.filiais.map(n).includes(codigo))) {
		throw new ErroParametros('nao_encontrado', 'Empresa não encontrada ou não liberada para você (Colaboradores > Liberação de filial).');
	}
	const [e] = await consultar(`SELECT FILIAL filial, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, TRIM(CIDADE) cidade, TRIM(ESTADO) estado
		FROM empresas WHERE FILIAL = :codigo`, { codigo });
	if (!e) throw new ErroParametros('nao_encontrado', 'Empresa não encontrada ou não liberada para você (Colaboradores > Liberação de filial).');
	return { filial: n(e.filial), nome: t(e.nome_fantasia) || t(e.razao_social), razao_social: t(e.razao_social), cidade: t(e.cidade), estado: t(e.estado) };
}

async function nomesServicos(codigos) {
	const lista = [...new Set(codigos.map(n).filter((c) => c > 0))];
	if (!lista.length) return {};
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(APLICACAO) nome, COALESCE(ATIVO, 'S') ativo FROM ${PUB()}.cad_serv WHERE CODIGO IN (${lista.join(',')})`);
	return Object.fromEntries(linhas.map((l) => [n(l.codigo), { codigo: n(l.codigo), nome: t(l.nome), ativo: t(l.ativo) === 'N' ? 'N' : 'S' }]));
}

async function dadosContas(codigos) {
	const lista = [...new Set(codigos.map(n).filter((c) => c > 0))];
	if (!lista.length) return {};
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(COD_CONTABIL) cod_contabil, TRIM(COD_RELACIONAL) cod_relacional, ANA_SIN ana_sin, ATIVA ativa
		FROM plano_contabil WHERE CODIGO IN (${lista.join(',')})`);
	return Object.fromEntries(linhas.map((l) => [n(l.codigo), {
		codigo: n(l.codigo), nome: t(l.nome), cod_contabil: t(l.cod_contabil), cod_relacional: t(l.cod_relacional) === '0' ? '' : t(l.cod_relacional),
		analitica: t(l.ana_sin) !== 'S', ativa: t(l.ativa) !== 'N',
	}]));
}

async function dadosHistoricos(codigos) {
	const lista = [...new Set(codigos.map(n).filter((c) => c > 0))];
	if (!lista.length) return {};
	const linhas = await consultar(`SELECT ID_HISTORICO codigo, TRIM(DESCRICAO) nome, TRIM(COD_RELACIONAL) cod_relacional FROM contabil_historico WHERE ID_HISTORICO IN (${lista.join(',')})`);
	return Object.fromEntries(linhas.map((l) => [n(l.codigo), { codigo: n(l.codigo), nome: t(l.nome), cod_relacional: t(l.cod_relacional) === '0' ? '' : t(l.cod_relacional) }]));
}

const COLUNAS = () => [...Object.values(SERVICOS), ...Object.values(CONTAS), ...Object.values(OPCOES)].map((c) => c.coluna);

/** Linha de parâmetros da empresa (a primeira, se houver mais de uma) ou null. */
async function linhaDaEmpresa(filial, opcoes = {}) {
	const [r] = await consultar(`SELECT ID id, ${COLUNAS().join(', ')}, LOTE_EXPORTACAO lote_exportacao, ${dataSql('DATA_EXPORT_DEFINITIVO')} data_export_definitivo,
			${dataSql('DATA_CADASTRO')} data_cadastro, ${dataSql('DATA_ALTERACAO')} data_alteracao
		FROM contabil_param_imobiliaria WHERE LIG_ID_FILIAL = :filial ORDER BY ID LIMIT 1${opcoes.paraAlterar ? ' FOR UPDATE' : ''}`, { filial },
		opcoes.transaction ? { transaction: opcoes.transaction } : {});
	return r || null;
}

async function listasDaEmpresa(filial) {
	const [historicos, extras] = await Promise.all([
		consultar(`SELECT LIG_ID_SERVICO servico, LIG_ID_HISTORICO historico, PROVISAO_BAIXA operacao FROM contabil_param_imobiliaria_historico
			WHERE LIG_ID_FILIAL = :filial ORDER BY LIG_ID_SERVICO, PROVISAO_BAIXA = 'P', LIG_ID_HISTORICO, ID`, { filial }),
		consultar(`SELECT LIG_ID_SERVICO servico, LIG_ID_CONTA_DEBITO debito, LIG_ID_CONTA_CREDITO credito FROM contabil_param_imobiliaria_extras
			WHERE LIG_ID_FILIAL = :filial ORDER BY LIG_ID_SERVICO, ID`, { filial }),
	]);
	return {
		historicos: historicos.map((h) => ({ servico: n(h.servico), historico: n(h.historico), operacao: t(h.operacao) === 'B' ? 'B' : 'P' })),
		extras: extras.map((e) => ({ servico: n(e.servico), debito: n(e.debito), credito: n(e.credito) })),
	};
}

/** Os parâmetros da empresa como a tela usa (com os nomes dos serviços, contas e históricos). */
async function ler(filial, acesso = {}) {
	const emp = await empresa(filial, acesso);
	const r = await linhaDaEmpresa(emp.filial);
	const listas = r ? await listasDaEmpresa(emp.filial) : { historicos: [], extras: [] };
	const servicos = Object.fromEntries(Object.entries(SERVICOS).map(([k, c]) => [k, r ? n(r[c.coluna]) : 0]));
	const contas = Object.fromEntries(Object.entries(CONTAS).map(([k, c]) => [k, r ? n(r[c.coluna]) : 0]));
	const opcoes = Object.fromEntries(Object.entries(OPCOES).map(([k, c]) => [k, r && t(r[c.coluna]) === 'S' ? 'S' : 'N']));
	const [nServ, nContas, nHist] = await Promise.all([
		nomesServicos([...Object.values(servicos), ...listas.historicos.map((h) => h.servico), ...listas.extras.map((e) => e.servico)]),
		dadosContas([...Object.values(contas), ...listas.extras.flatMap((e) => [e.debito, e.credito])]),
		dadosHistoricos(listas.historicos.map((h) => h.historico)),
	]);
	// Itens repetidos gravados antes (o desktop não impedia em gravações simultâneas): marcados para a tela avisar
	const repetido = (lista, chave) => { const vistos = new Set(); return lista.map((x) => { const k = chave(x); const r = vistos.has(k); vistos.add(k); return r; }); };
	const hRep = repetido(listas.historicos, (h) => `${h.servico}|${h.historico}|${h.operacao}`);
	const eRep = repetido(listas.extras, (e) => `${e.servico}|${e.debito}|${e.credito}`);
	const servico = (c) => (c ? nServ[c] || { codigo: c, nome: '', inexistente: true } : null);
	const conta = (c) => (c ? nContas[c] || { codigo: c, nome: '', inexistente: true } : null);
	return {
		empresa: emp,
		existe: !!r,
		id: r ? n(r.id) : 0,
		data_cadastro: r ? r.data_cadastro : null,
		data_alteracao: r ? r.data_alteracao : null,
		exportacao: { lote: r ? n(r.lote_exportacao) : 0, data_definitivo: r ? r.data_export_definitivo : null },
		servicos: Object.fromEntries(Object.entries(servicos).map(([k, c]) => [k, servico(c)])),
		contas: Object.fromEntries(Object.entries(contas).map(([k, c]) => [k, conta(c)])),
		opcoes,
		historicos: listas.historicos.map((h, i) => ({
			...h, repetido: hRep[i], operacao_texto: OPERACOES[h.operacao], servico_nome: (nServ[h.servico] || {}).nome || '',
			historico_nome: (nHist[h.historico] || {}).nome || '', cod_relacional: (nHist[h.historico] || {}).cod_relacional || '',
		})),
		extras: listas.extras.map((e, i) => ({ ...e, repetido: eRep[i], servico_nome: (nServ[e.servico] || {}).nome || '', conta_debito: conta(e.debito), conta_credito: conta(e.credito) })),
	};
}

/** Catálogo da tela: os serviços, os grupos de contas e as opções com os rótulos e as explicações. */
function catalogo() {
	return {
		servicos: Object.entries(SERVICOS).map(([chave, c]) => ({ chave, rotulo: c.rotulo, ajuda: c.ajuda })),
		grupos_contas: GRUPOS_CONTAS.map((g) => ({
			chave: g.chave, servico: g.servico, titulo: g.titulo, descricao: g.descricao,
			debito: { chave: `${g.chave}_debito`, rotulo: g.debito[1] }, credito: { chave: `${g.chave}_credito`, rotulo: g.credito[1] },
		})),
		opcoes: Object.entries(OPCOES).map(([chave, c]) => ({ chave, rotulo: c.rotulo, ajuda: c.ajuda })),
		operacoes: OPERACOES,
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Gravação
 * ------------------------------------------------------------------------------------------------------------- */

/** Lê e valida o corpo: códigos inteiros, listas sem repetidos e códigos existentes (422 com todos os problemas). */
async function validar(corpo = {}) {
	const erros = [];
	const lerCodigo = (valor, rotulo) => {
		if (valor === undefined || valor === null || valor === '') return 0;
		const c = inteiro(typeof valor === 'object' ? valor.codigo : valor);
		if (c === null) { erros.push(`${rotulo}: código inválido.`); return 0; }
		return c;
	};
	const servicos = Object.fromEntries(Object.entries(SERVICOS).map(([k, c]) => [k, lerCodigo((corpo.servicos || {})[k], c.rotulo)]));
	const contas = Object.fromEntries(Object.entries(CONTAS).map(([k, c]) => [k, lerCodigo((corpo.contas || {})[k], c.rotulo)]));
	const opcoes = Object.fromEntries(Object.entries(OPCOES).map(([k]) => [k, ['S', true, 1, '1'].includes((corpo.opcoes || {})[k]) ? 'S' : 'N']));
	const historicos = [];
	const vistosH = new Set();
	(Array.isArray(corpo.historicos) ? corpo.historicos : []).forEach((h, i) => {
		const servico = lerCodigo(h && h.servico, `Histórico ${i + 1}: serviço`);
		const historico = lerCodigo(h && h.historico, `Histórico ${i + 1}: histórico`);
		const operacao = String((h && h.operacao) || '').toUpperCase();
		if (!servico) erros.push(`Histórico ${i + 1}: informe o serviço.`);
		if (!historico) erros.push(`Histórico ${i + 1}: informe o histórico contábil.`);
		if (!OPERACOES[operacao]) erros.push(`Histórico ${i + 1}: informe a operação (baixa ou provisão).`);
		const chave = `${servico}|${historico}|${operacao}`;
		if (servico && historico && OPERACOES[operacao]) {
			if (vistosH.has(chave)) erros.push(`Histórico ${i + 1}: o serviço ${servico} com o histórico ${historico} na ${OPERACOES[operacao].toLowerCase()} já está na lista.`);
			vistosH.add(chave);
			historicos.push({ servico, historico, operacao });
		}
	});
	const extras = [];
	const vistosE = new Set();
	(Array.isArray(corpo.extras) ? corpo.extras : []).forEach((e, i) => {
		const servico = lerCodigo(e && e.servico, `Extra ${i + 1}: serviço`);
		const debito = lerCodigo(e && e.debito, `Extra ${i + 1}: conta de débito`);
		const credito = lerCodigo(e && e.credito, `Extra ${i + 1}: conta de crédito`);
		if (!servico) erros.push(`Extra ${i + 1}: informe o serviço extra.`);
		if (!debito) erros.push(`Extra ${i + 1}: informe a conta de débito.`);
		if (!credito) erros.push(`Extra ${i + 1}: informe a conta de crédito.`);
		const chave = `${servico}|${debito}|${credito}`;
		if (servico && debito && credito) {
			if (vistosE.has(chave)) erros.push(`Extra ${i + 1}: o serviço ${servico} com essas contas já está na lista.`);
			vistosE.add(chave);
			extras.push({ servico, debito, credito });
		}
	});
	// Códigos que não existem nos cadastros
	const [nServ, nContas, nHist] = await Promise.all([
		nomesServicos([...Object.values(servicos), ...historicos.map((h) => h.servico), ...extras.map((e) => e.servico)]),
		dadosContas([...Object.values(contas), ...extras.flatMap((e) => [e.debito, e.credito])]),
		dadosHistoricos(historicos.map((h) => h.historico)),
	]);
	Object.entries(servicos).forEach(([k, c]) => { if (c && !nServ[c]) erros.push(`${SERVICOS[k].rotulo}: o serviço ${c} não existe.`); });
	Object.entries(contas).forEach(([k, c]) => { if (c && !nContas[c]) erros.push(`${CONTAS[k].rotulo}: a conta contábil ${c} não existe.`); });
	historicos.forEach((h, i) => {
		if (!nServ[h.servico]) erros.push(`Histórico ${i + 1}: o serviço ${h.servico} não existe.`);
		if (!nHist[h.historico]) erros.push(`Histórico ${i + 1}: o histórico contábil ${h.historico} não existe.`);
	});
	extras.forEach((e, i) => {
		if (!nServ[e.servico]) erros.push(`Extra ${i + 1}: o serviço ${e.servico} não existe.`);
		if (!nContas[e.debito]) erros.push(`Extra ${i + 1}: a conta de débito ${e.debito} não existe.`);
		if (!nContas[e.credito]) erros.push(`Extra ${i + 1}: a conta de crédito ${e.credito} não existe.`);
	});
	if (erros.length) throw new ErroParametros('invalido', `Confira os parâmetros:<br>${erros.join('<br>')}`, { erros });
	return { servicos, contas, opcoes, historicos, extras };
}

/**
 * Grava os parâmetros da empresa (inclui na primeira vez) e as duas listas, numa transação. Devolve { acao, antes,
 * depois, empresa } para a auditoria (acao: 'I' inclusão, 'A' alteração).
 */
async function gravar(filial, corpo, acesso = {}) {
	const emp = await empresa(filial, acesso);
	const dados = await validar(corpo);
	const antes = await ler(emp.filial, acesso);
	const valores = {};
	Object.entries(SERVICOS).forEach(([k, c]) => { valores[c.coluna] = dados.servicos[k]; });
	Object.entries(CONTAS).forEach(([k, c]) => { valores[c.coluna] = dados.contas[k]; });
	Object.entries(OPCOES).forEach(([k, c]) => { valores[c.coluna] = dados.opcoes[k]; });
	const colunas = Object.keys(valores);
	const acao = await principal.transaction(async (transaction) => {
		const atual = await linhaDaEmpresa(emp.filial, { transaction, paraAlterar: true });
		if (atual) {
			await principal.query(`UPDATE contabil_param_imobiliaria SET ${colunas.map((c) => `\`${c}\` = :${c}`).join(', ')}, DATA_ALTERACAO = :hoje WHERE ID = :id`, {
				replacements: { ...valores, hoje: hoje(), id: n(atual.id) }, type: QueryTypes.UPDATE, transaction,
			});
		} else {
			await principal.query(`INSERT INTO contabil_param_imobiliaria (LIG_ID_FILIAL, DATA_CADASTRO, ${colunas.map((c) => `\`${c}\``).join(', ')})
				VALUES (:filial, :hoje, ${colunas.map((c) => `:${c}`).join(', ')})`, {
				replacements: { ...valores, filial: emp.filial, hoje: hoje() }, type: QueryTypes.INSERT, transaction,
			});
		}
		await principal.query('DELETE FROM contabil_param_imobiliaria_historico WHERE LIG_ID_FILIAL = :filial', { replacements: { filial: emp.filial }, transaction });
		await principal.query('DELETE FROM contabil_param_imobiliaria_extras WHERE LIG_ID_FILIAL = :filial', { replacements: { filial: emp.filial }, transaction });
		for (const h of dados.historicos) {
			await principal.query(`INSERT INTO contabil_param_imobiliaria_historico (LIG_ID_FILIAL, LIG_ID_SERVICO, LIG_ID_HISTORICO, PROVISAO_BAIXA)
				VALUES (:filial, :servico, :historico, :operacao)`, { replacements: { filial: emp.filial, ...h }, type: QueryTypes.INSERT, transaction });
		}
		for (const e of dados.extras) {
			await principal.query(`INSERT INTO contabil_param_imobiliaria_extras (LIG_ID_FILIAL, LIG_ID_SERVICO, LIG_ID_CONTA_DEBITO, LIG_ID_CONTA_CREDITO)
				VALUES (:filial, :servico, :debito, :credito)`, { replacements: { filial: emp.filial, ...e }, type: QueryTypes.INSERT, transaction });
		}
		return atual ? 'A' : 'I';
	});
	const depois = await ler(emp.filial, acesso);
	return { acao, antes, depois, empresa: emp };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Auditoria
 * ------------------------------------------------------------------------------------------------------------- */

const ROTULOS = {
	...Object.fromEntries(Object.entries(SERVICOS).map(([k, c]) => [`servico_${k}`, c.rotulo])),
	...Object.fromEntries(Object.entries(CONTAS).map(([k, c]) => [`conta_${k}`, `Conta ${c.rotulo.charAt(0).toLowerCase()}${c.rotulo.slice(1)}`])),
	...Object.fromEntries(Object.entries(OPCOES).map(([k, c]) => [`opcao_${k}`, c.rotulo])),
	historicos: 'Históricos contábeis por serviço',
	extras: 'Serviços extras',
};

/** Os parâmetros em texto, campo a campo, para o "antes" e o "depois" da auditoria (as listas viram um texto só). */
function paraLog(p) {
	if (!p || !p.existe) return null;
	const nome = (x) => (x ? `${x.codigo}${x.nome ? ` - ${x.nome}` : ''}` : '');
	const conta = (x) => (x ? `${x.codigo}${x.cod_contabil ? ` ${x.cod_contabil}` : ''}${x.nome ? ` - ${x.nome}` : ''}` : '');
	return {
		...Object.fromEntries(Object.keys(SERVICOS).map((k) => [`servico_${k}`, nome(p.servicos[k])])),
		...Object.fromEntries(Object.keys(CONTAS).map((k) => [`conta_${k}`, conta(p.contas[k])])),
		...Object.fromEntries(Object.keys(OPCOES).map((k) => [`opcao_${k}`, p.opcoes[k] === 'S' ? 'Sim' : 'Não'])),
		// Listas em ordem fixa (serviço, operação, histórico / serviço, débito, crédito): o diff mostra só o que mudou de lugar
		historicos: [...p.historicos].sort((a, b) => a.servico - b.servico || a.operacao.localeCompare(b.operacao) || a.historico - b.historico).map((h) => `${h.servico} ${h.operacao_texto.toLowerCase()}: ${h.historico}${h.historico_nome ? ` - ${h.historico_nome}` : ''}`).join('; '),
		extras: [...p.extras].sort((a, b) => a.servico - b.servico || a.debito - b.debito || a.credito - b.credito).map((e) => `${e.servico}${e.servico_nome ? ` - ${e.servico_nome}` : ''} D ${e.debito} C ${e.credito}`).join('; '),
	};
}

module.exports = { ler, gravar, validar, catalogo, empresa, paraLog, ROTULOS, SERVICOS, CONTAS, OPCOES, GRUPOS_CONTAS, ErroParametros };
