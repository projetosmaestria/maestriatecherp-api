// Dados mínimos (fictícios) dos cenários da baixa de recebimentos nos bancos de teste itbaixa_*: empresa, parâmetros,
// colaboradores e permissões, contas (banco, Pix, caixas), cartões, tipos de recebimento, plano financeiro e clientes
// com crédito. Os títulos são criados por cenário (novoTitulo). Nada aqui é copiado de base de cliente.
//
// Códigos fixos (os testes usam as constantes exportadas):
//   usuários: 1 Supervisor (supervisor, nunca abre caixa: baixas na conta)  3 Rafael (sem supervisor, só 102.01/.08/.09 e
//             visibilidade; baixa sem caixa na conta 10)  4 Juliana (todas as permissões da baixa, caixa 20)
//             6 Marcos (todas as permissões da baixa, caixa 21 — caixa encerrado)  7 Paula (como Rafael + 102.25, sem 102.17)
//   contas: 10 Banco Teste (B)  11 Banco Pix (B, PIX S com plano/centro)  12 Banco sem Pix (B, PIX N)
//           20 Caixa Loja (C)  21 Caixa Entregas (C)
//   cartões (ct_cartao.CODIGO, conta 11): 1 débito 1,5%  2 crédito administradora 3,5% / 30 dias  3 crédito loja 2,99% / 3x 30 dias
//   tipos de recebimento: 1 Dinheiro (sem juros)  2 Boleto (0,1% ao dia, multa 2%, planos de juros/multa/desconto)  3 Sem movimento (MOVIMENTO_CONTA N)
//   plano: 101 Receitas  201 Juros  202 Multas  203 Descontos  301 Transferências
const { conectar, T } = require('./conexao');

const U = { SUPERVISOR: 1, RAFAEL: 3, JULIANA: 4, MARCOS: 6, PAULA: 7 };
const CONTA = { BANCO: 10, PIX: 11, SEM_PIX: 12, CAIXA_LOJA: 20, CAIXA_ENTREGAS: 21 };
const CARTAO = { DEBITO: 1, CREDITO_ADM: 2, CREDITO_LOJA: 3 };
const TIPO = { DINHEIRO: 1, BOLETO: 2, SEM_MOVIMENTO: 3 };
const PLANO = { RECEITA: 101, JUROS: 201, MULTA: 202, DESCONTO: 203, TRANSFERENCIA: 301 };
const TOKEN_API = 'itbaixa-token-de-teste-0000000000000000000000000';
const VISIBILIDADE = ['102.01', '102.08', '102.09', '102.14', '102.39', '141.07', '154.01'];
const AJUSTES = ['102.17', '102.22', '102.24', '102.25', '102.37'];

const p2 = (n) => String(n).padStart(2, '0');
function hoje(deslocamento = 0) {
	const d = new Date();
	d.setDate(d.getDate() + deslocamento);
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

async function inserir(con, banco, tabela, linhas) {
	const lista = Array.isArray(linhas) ? linhas : [linhas];
	if (!lista.length) return null;
	// Linhas com colunas diferentes: uma a uma (o INSERT de várias linhas usa as colunas da primeira)
	const assinatura = (l) => Object.keys(l).join(',');
	if (lista.some((l) => assinatura(l) !== assinatura(lista[0]))) {
		let primeiro = null;
		for (const l of lista) { const id = await inserir(con, banco, tabela, l); if (primeiro === null) primeiro = id; }
		return primeiro;
	}
	const colunas = Object.keys(lista[0]);
	const [r] = await con.query(`INSERT INTO ${T(banco, tabela)} (${colunas.map((c) => `\`${c}\``).join(',')}) VALUES ?`, [lista.map((l) => colunas.map((c) => l[c]))]);
	return r.insertId;
}

/** Grava a base dos cenários (bancos recém-criados). */
async function gravarBase() {
	const con = await conectar();
	try {
		const [[ja]] = await con.query(`SELECT COUNT(*) n FROM ${T('publico', 'cad_vend')}`);
		if (ja.n > 0) throw new Error('Os bancos de teste já têm dados: recrie-os (node test/integracao/banco/estrutura.js criar).');
		await inserir(con, 'principal', 'empresas', { FILIAL: 1, NOME_REDUZ: 'Empresa Teste', NOME_FANTASIA: 'Empresa de Teste Ltda', CNPJ: '00.000.000/0001-91', ATIVO: 'S', BLOQ_CRED_CLI: 'N', DOC_OBRIGATORIO: 'N' });
		await con.query(`UPDATE ${T('principal', 'parametros')} SET CAMPO_CREDITO_BAIXA_RECEBER = 'C', CREDITO_OUTRO_CLIENTE_FORNECEDO = 'N', ATUAL_DATA_RECEB = 'N',
			DESC_MAX_RECEB = 10, CONCILIACAO_BAIXA = 'N', EMPRESA_CHEQUE_DESCONTADO = 'N', TIPO_PGTO_COMIS = 'P', LIBER_COMIS = 'AP', TRANSFERENCIAS = ${PLANO.TRANSFERENCIA}`);
		const [[par]] = await con.query(`SELECT COUNT(*) n FROM ${T('principal', 'parametros')}`);
		if (!par.n) throw new Error('principal.parametros vazio na origem: a baixa precisa de uma linha de parâmetros.');
		await inserir(con, 'principal', 'parametro_api_sax', { TOKEN: TOKEN_API, ATIVO: 'S', PERMITIR_TODAS_EMPRESAS: 'S', PERMITIR_TODAS_MARCAS: 'S', PERMITIR_TODOS_FORNECEDORES: 'S', PERMITIR_TODOS_SETORES: 'S' });

		const vend = (CODIGO, NOME, SUPERVISOR) => ({ CODIGO, NOME, APELIDO: NOME.split(' ')[0], TIPO: 'V', ACESSO: 'S', ATIVO: 'S', SUPERVISOR, BLOQUEADO: 'N', SENHA: '' });
		await inserir(con, 'publico', 'cad_vend', [vend(U.SUPERVISOR, 'Supervisor Teste', 'S'), vend(U.RAFAEL, 'Rafael Teste', 'N'), vend(U.JULIANA, 'Juliana Teste', 'N'), vend(U.MARCOS, 'Marcos Teste', 'N'), vend(U.PAULA, 'Paula Teste', 'N')]);
		const perms = [];
		for (const p of VISIBILIDADE) perms.push({ VENDEDOR: U.RAFAEL, OPCOES: p });
		for (const u of [U.JULIANA, U.MARCOS]) for (const p of [...VISIBILIDADE, ...AJUSTES]) perms.push({ VENDEDOR: u, OPCOES: p });
		for (const p of [...VISIBILIDADE, '102.25']) perms.push({ VENDEDOR: U.PAULA, OPCOES: p });
		await inserir(con, 'principal', 'permissoes', perms);
		await inserir(con, 'principal', 'usuario_filial', [U.RAFAEL, U.JULIANA, U.MARCOS, U.PAULA].map((u) => ({ LIG_ID_USUARIO: u, LIG_ID_FILIAL: 1, PRIORIDADE: 1 })));

		await inserir(con, 'principal', 'plano_financeiro', [
			[PLANO.RECEITA, 'Receitas de vendas'], [PLANO.JUROS, 'Juros recebidos'], [PLANO.MULTA, 'Multas recebidas'], [PLANO.DESCONTO, 'Descontos concedidos'], [PLANO.TRANSFERENCIA, 'Transferências'],
		].map(([CODIGO, NOME]) => ({ CODIGO, NOME, COD_CONTABIL: `9.${CODIGO}`, TIPO: 'O', ATIVO: 'S', PLANO_CONTAS: 'A' })));

		const conta = (CODIGO, NOME, TIPO_CONTA, extra = {}) => ({ CODIGO, NOME, TIPO_CONTA, FILIAL: 1, ATIVA: 'S', PIX: 'N', ID_PLANOFINANCEIRO_PIX: 0, ID_CENTROCUSTO_PIX: 0, SALDO_SISTEMA: 0, SALDO_CONCILIADO: 0, ...extra });
		await inserir(con, 'financeiro', 'ct_mvto', [
			conta(CONTA.BANCO, 'Banco Teste', 'B'), conta(CONTA.PIX, 'Banco Pix', 'B', { PIX: 'S', ID_PLANOFINANCEIRO_PIX: PLANO.RECEITA, ID_CENTROCUSTO_PIX: 1 }),
			conta(CONTA.SEM_PIX, 'Banco sem Pix', 'B'), conta(CONTA.CAIXA_LOJA, 'Caixa Loja', 'C'), conta(CONTA.CAIXA_ENTREGAS, 'Caixa Entregas', 'C'),
		]);
		const cv = [{ VENDEDOR: U.RAFAEL, CONTA: CONTA.BANCO, PADRAO: 'S' }, { VENDEDOR: U.PAULA, CONTA: CONTA.BANCO, PADRAO: 'S' }];
		for (const u of [U.JULIANA, U.MARCOS]) for (const c of Object.values(CONTA)) cv.push({ VENDEDOR: u, CONTA: c, PADRAO: 'N' });
		await inserir(con, 'financeiro', 'conta_vendedor', cv);
		const cartao = (CODIGO, CARTAO, NOME, TIPO_CAR, TIPO_FIN, JUROS, INTER_PARCELAS, QTDE_PARCELAS = 1) => ({
			CODIGO, CONTA: CONTA.PIX, CARTAO, NOME, TIPO_CAR, TIPO_FIN, JUROS, INTER_PARCELAS, QTDE_PARCELAS, TAXA_SERV: 0, VOUCHER: 'N', ATIVO: 'S', INTEGRAR_CONCILIADORA: 'N', DESC_AVISTA: 0, PARCELA_INICIAL: 1, PARCELA_FINAL: 12,
		});
		await inserir(con, 'financeiro', 'ct_cartao', [
			cartao(CARTAO.DEBITO, 1, 'Débito teste', 'D', '', 1.5, 1), cartao(CARTAO.CREDITO_ADM, 2, 'Crédito administradora', 'C', 'A', 3.5, 30),
			cartao(CARTAO.CREDITO_LOJA, 3, 'Visa crédito parcelado loja', 'C', 'L', 2.99, 30, 3),
		]);
		const tipo = (CODIGO, NOME, extra = {}) => ({ CODIGO, NOME, FILIAL: 1, ATIVO: 'S', TIPO_JUROS: 'S', JUROS: 0, MULTA: 0, DIAS_MULTA: 0, MOVIMENTO_CONTA: 'S', USA_PAG_REC_ANTECIPADO: 'N', INSTRUCOES_JUROS: '', CONFIGURACAO: '', ...extra });
		await inserir(con, 'financeiro', 'tip_rece', [
			tipo(TIPO.DINHEIRO, 'Dinheiro'),
			tipo(TIPO.BOLETO, 'Boleto', { JUROS: 0.1, MULTA: 2, PLANO_FINANCEIRO_JUROS_ID: PLANO.JUROS, CENTRO_CUSTO_JUROS_ID: 1, PLANO_FINANCEIRO_MULTA_ID: PLANO.MULTA, CENTRO_CUSTO_MULTA_ID: 1, PLANO_FINANCEIRO_DESCONTO_ID: PLANO.DESCONTO, CENTRO_CUSTO_DESCONTO_ID: 1 }),
			tipo(TIPO.SEM_MOVIMENTO, 'Sem movimento de conta', { MOVIMENTO_CONTA: 'N' }),
		]);
	} finally {
		await con.end();
	}
}

/** Cliente novo, com crédito inicial lançado em cred_clie (saldo do cadastro = soma dos lançamentos). */
async function novoCliente({ nome, credito = 0, liberado = null } = {}) {
	const con = await conectar();
	try {
		const [[m]] = await con.query(`SELECT GREATEST(IFNULL(MAX(CODIGO), 0), 500) + 1 c FROM ${T('publico', 'cad_clie')}`);
		const codigo = m.c;
		await inserir(con, 'publico', 'cad_clie', { CODIGO: codigo, NOME: nome || `Cliente teste ${codigo}`, APELIDO: `Cliente ${codigo}`, ATIVO: 'S', CREDITO: credito, CRED_LIBERADO: liberado === null ? credito : liberado });
		if (credito > 0) await inserir(con, 'financeiro', 'cred_clie', { CLIENTE: codigo, VALOR: credito, DATA: hoje(-30), HISTORICO: 'Saldo inicial do teste', CREDITO_DEBITO: 'C', CARAC_CREDITO: 'N', NOTA_ID: 0 });
		return codigo;
	} finally {
		await con.end();
	}
}

let documento = 0;
const LOTE = Date.now().toString(36).slice(-4);
/** Título a receber em aberto (manual: CHAVE_MVTO 0). Devolve o CODIGO. */
async function novoTitulo({ cliente, valor = 100, vencimento = hoje(), tipo = TIPO.DINHEIRO, vendedor = U.RAFAEL, desconto = 0, acrescimo = 0, extras = {} }) {
	const con = await conectar();
	try {
		const venc = vencimento;
		return await inserir(con, 'financeiro', 'ct_receb', {
			FILIAL: 1, DOCUMENTO: `IT-${LOTE}-${++documento}`, CLIENTE: cliente, VALOR: valor, VENCIMENTO: venc, HISTORICO: 'Titulo de teste', CENTRO_CUSTO: PLANO.RECEITA,
			DEPART: 1, SERIE: 0, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: tipo, COMPETENCIA: `${venc.slice(5, 7)}/${venc.slice(0, 4)}`, VENDEDOR: vendedor,
			DATA_LANCAMENTO: hoje(-40), DESCONTO: desconto, JUROS: 0, ACRESCIMO: acrescimo, CHAVE_MVTO: 0, PARCELA: 1, PROVISAO: 'N', AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, COD_CAIXA: 0, ...extras,
		});
	} finally {
		await con.end();
	}
}

/**
 * Agrupamento/desmembramento como o desktop grava (ver demo/dados/baixa_especies.js, agrupamentos()): os originadores
 * recebem AGRUP_DESTINO = grupo e os títulos gerados AGRUP_ORIGEM = grupo. Devolve { grupo, originadores, gerados }.
 */
async function agrupar({ originadores, gerados }) {
	const con = await conectar();
	try {
		const [[g]] = await con.query(`SELECT IFNULL(MAX(AGRUP_DESTINO), 0) + 1 g FROM ${T('financeiro', 'ct_receb')}`);
		await con.query(`UPDATE ${T('financeiro', 'ct_receb')} SET AGRUP_DESTINO = ? WHERE CODIGO IN (?)`, [g.g, originadores]);
		const novos = [];
		for (const x of gerados) novos.push(await novoTituloCon(con, { ...x, extras: { ...(x.extras || {}), AGRUP_ORIGEM: g.g } }));
		return { grupo: g.g, originadores, gerados: novos };
	} finally {
		await con.end();
	}
}
async function novoTituloCon(con, x) {
	const venc = x.vencimento || hoje();
	return inserir(con, 'financeiro', 'ct_receb', {
		FILIAL: 1, DOCUMENTO: `AG-${LOTE}-${++documento}`, CLIENTE: x.cliente, VALOR: x.valor, VENCIMENTO: venc, HISTORICO: 'Titulo gerado por agrupamento (teste)', CENTRO_CUSTO: PLANO.RECEITA,
		DEPART: 1, SERIE: 0, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: x.tipo || TIPO.DINHEIRO, COMPETENCIA: `${venc.slice(5, 7)}/${venc.slice(0, 4)}`, VENDEDOR: U.RAFAEL,
		DATA_LANCAMENTO: hoje(-2), DESCONTO: 0, JUROS: 0, ACRESCIMO: 0, CHAVE_MVTO: 0, PARCELA: 1, PROVISAO: 'N', AGRUP_DESTINO: 0, COD_CAIXA: 0, ...(x.extras || {}),
	});
}

/** Muda um parâmetro do sistema (principal.parametros) ou da empresa 1 (principal.empresas). */
async function parametro(tabela, coluna, valor) {
	const con = await conectar();
	try {
		await con.query(`UPDATE ${T('principal', tabela)} SET \`${coluna}\` = ?${tabela === 'empresas' ? ' WHERE FILIAL = 1' : ''}`, [valor]);
	} finally {
		await con.end();
	}
}

module.exports = { U, CONTA, CARTAO, TIPO, PLANO, TOKEN_API, AJUSTES, hoje, gravarBase, novoCliente, novoTitulo, agrupar, parametro, inserir };
