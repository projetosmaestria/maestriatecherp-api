const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Contas movimento
 * (controllers/financeiro/contas_movimento.js). A listagem usa o Sequelize sobre ct_mvto (apelido "ct_mvto").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => db_financeiro.query(sql, { type: QueryTypes.SELECT, replacements });

const TIPOS_CONTA = { B: 'Bancária', C: 'Caixa', F: 'Financeiro', T: 'Transição' };
const sn = (coluna) => `IF(${coluna} = 'S', 'S', 'N')`;
// Sem banco o SAX grava '000-0'
const SEM_BANCO = "(ct_mvto.BANCO = '000-0' OR TRIM(ct_mvto.BANCO) = '')";
const MOVIMENTOS = () => `${FIN()}.mv_conta`;
const LIBERACOES = () => `${FIN()}.conta_vendedor`;
const TIPOS_REC = () => `${FIN()}.tip_rece`;
const NOME_EMPRESA = () => `(SELECT CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.NOME_FANTASIA))) FROM ${P()}_principal.empresas e WHERE e.FILIAL = ct_mvto.FILIAL)`;
const NOME_BANCO = () => `(SELECT TRIM(b.NOME) FROM ${P()}_publico.bancos b WHERE b.CODIGO = ct_mvto.BANCO AND NOT ${SEM_BANCO})`;
const ULTIMO_MOVIMENTO = () => `(SELECT MAX(m.DATA_MVTO) FROM ${MOVIMENTOS()} m WHERE m.CONTA = ct_mvto.CODIGO)`;
const NAO_CONCILIADOS = () => `(SELECT COUNT(*) FROM ${MOVIMENTOS()} m WHERE m.CONTA = ct_mvto.CODIGO AND m.CONCILIADO = 'N')`;
const COLABORADORES = () => `(SELECT COUNT(*) FROM ${LIBERACOES()} cv WHERE cv.CONTA = ct_mvto.CODIGO)`;
const CONCILIADORA = "IF(COALESCE(ct_mvto.FORNECEDOR_CONCILIADORA_ID, 0) > 0, 'S', 'N')";
const TIPOS_CARTEIRA = { SR: 'Sem registro', RG: 'Com registro' };
// Nomes dos vínculos do desktop (0 = sem vínculo)
const NOME_PLANO_PIX = () => `(SELECT TRIM(p.NOME) FROM ${P()}_principal.plano_financeiro p WHERE p.CODIGO = ct_mvto.ID_PLANOFINANCEIRO_PIX AND ct_mvto.ID_PLANOFINANCEIRO_PIX > 0)`;
const NOME_CENTRO_PIX = () => `(SELECT TRIM(c.NOME) FROM ${P()}_principal.centro_custo c WHERE c.CODIGO = ct_mvto.ID_CENTROCUSTO_PIX AND ct_mvto.ID_CENTROCUSTO_PIX > 0)`;
const NOME_CONTA_CONTABIL = () => `(SELECT CONCAT(TRIM(pc.COD_CONTABIL), ' ', TRIM(pc.NOME)) FROM ${P()}_principal.plano_contabil pc WHERE pc.CODIGO = ct_mvto.LIG_ID_CONTA_CONTABIL AND ct_mvto.LIG_ID_CONTA_CONTABIL > 0)`;
const NOME_HISTORICO = (coluna) => `(SELECT TRIM(h.DESCRICAO) FROM ${P()}_principal.contabil_historico h WHERE h.ID_HISTORICO = ct_mvto.${coluna} AND ct_mvto.${coluna} > 0)`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'ct_mvto.CODIGO' },
		nome: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'ct_mvto.NOME' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'ct_mvto.FILIAL' },
		tipo_conta: { rotulo: 'Tipo de conta', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'ct_mvto.TIPO_CONTA' },
		// 'Z' é conta ativa do sistema (o desktop sempre a mostra)
		ativa: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: "IF(ct_mvto.ATIVA = 'N', 'N', 'S')" },
		titular: { rotulo: 'Titular', grupo: 'Identificação', tipo: 'texto', sql: 'ct_mvto.TITULAR' },

		// Dados bancários
		banco: { rotulo: 'Banco', grupo: 'Dados bancários', tipo: 'lista', valorTexto: true, sql: 'ct_mvto.BANCO', semValor: SEM_BANCO },
		agencia: { rotulo: 'Agência', grupo: 'Dados bancários', tipo: 'texto', sql: 'ct_mvto.AGENCIA' },
		conta: { rotulo: 'Número da conta', grupo: 'Dados bancários', tipo: 'texto', sql: 'ct_mvto.CONTA' },
		codigo_convenio: { rotulo: 'Código do convênio (cobrança)', grupo: 'Dados bancários', tipo: 'texto', sql: 'ct_mvto.CODIGOCONVENIO' },
		codigo_carteira: { rotulo: 'Código da carteira (cobrança)', grupo: 'Dados bancários', tipo: 'texto', sql: 'ct_mvto.CODIGOCARTEIRA' },
		tipo_carteira: { rotulo: 'Tipo da carteira (cobrança)', grupo: 'Dados bancários', tipo: 'lista', valorTexto: true, sql: "IFNULL(ct_mvto.TIPOCARTEIRA, 'SR')" },
		ofx_banco: { rotulo: 'ID do banco (OFX)', grupo: 'Dados bancários', tipo: 'texto', sql: "IFNULL(ct_mvto.BANKID, '')" },
		ofx_agencia: { rotulo: 'ID da agência (OFX)', grupo: 'Dados bancários', tipo: 'texto', sql: "IFNULL(ct_mvto.BRANCHID, '')" },
		ofx_conta: { rotulo: 'ID da conta (OFX)', grupo: 'Dados bancários', tipo: 'texto', sql: "IFNULL(ct_mvto.ACCTID, '')" },

		// Saldos
		saldo_sistema: { rotulo: 'Saldo do sistema', grupo: 'Saldos', tipo: 'numero', unidade: 'R$', sql: 'ct_mvto.SALDO_SISTEMA' },
		saldo_conciliado: { rotulo: 'Saldo conciliado', grupo: 'Saldos', tipo: 'numero', unidade: 'R$', sql: 'ct_mvto.SALDO_CONCILIADO' },
		pendencias: {
			rotulo: 'Pendências (saldo do sistema − conciliado)', grupo: 'Saldos', tipo: 'numero', unidade: 'R$', sql: '(ct_mvto.SALDO_SISTEMA - ct_mvto.SALDO_CONCILIADO)',
		},
		limite: { rotulo: 'Limite', grupo: 'Saldos', tipo: 'numero', unidade: 'R$', sql: 'ct_mvto.LIMITE' },

		// Movimento
		get tem_movimento() {
			return {
				rotulo: 'Tem lançamentos', grupo: 'Movimento', tipo: 'sn',
				sql: `IF(EXISTS (SELECT 1 FROM ${MOVIMENTOS()} m WHERE m.CONTA = ct_mvto.CODIGO), 'S', 'N')`,
				ajuda: 'Contas com algum lançamento no movimento da conta (essas não podem ser excluídas; o caminho é inativar).',
			};
		},
		get nao_conciliados() {
			return { rotulo: 'Lançamentos não conciliados', grupo: 'Movimento', tipo: 'numero', sql: NAO_CONCILIADOS() };
		},
		get ultimo_movimento() {
			return { rotulo: 'Data do último lançamento', grupo: 'Movimento', tipo: 'data', sql: ULTIMO_MOVIMENTO() };
		},

		// Integrações e configurações
		open_finance: { rotulo: 'Habilitada no Open Finance', grupo: 'Integrações', tipo: 'sn', sql: "IF(ct_mvto.OPEN_FINANCE = 1, 'S', 'N')" },
		conciliadora: { rotulo: 'Configurada para a Conciliadora (cartões)', grupo: 'Integrações', tipo: 'sn', sql: CONCILIADORA },
		pix: { rotulo: 'Movimenta Pix', grupo: 'Integrações', tipo: 'sn', sql: sn('ct_mvto.PIX') },
		chave_pix: { rotulo: 'Chave Pix', grupo: 'Integrações', tipo: 'texto', sql: "IFNULL(TRIM(ct_mvto.CHAVE_PIX), '')" },
		tef: { rotulo: 'Usa TEF', grupo: 'Integrações', tipo: 'sn', sql: "IF(ct_mvto.TEF = 1, 'S', 'N')" },
		gerar_bi: { rotulo: 'Gera dados para o BI', grupo: 'Integrações', tipo: 'sn', sql: sn('ct_mvto.GERAR_BI') },
		valor_automatico: { rotulo: 'Preenche o valor pago na baixa de recebimento', grupo: 'Integrações', tipo: 'sn', sql: sn('ct_mvto.VLR_AUT') },
		get plano_pix() { return { rotulo: 'Plano financeiro do Pix', grupo: 'Integrações', tipo: 'texto', sql: `IFNULL(${NOME_PLANO_PIX()}, '')` }; },
		get centro_pix() { return { rotulo: 'Centro de custo do Pix', grupo: 'Integrações', tipo: 'texto', sql: `IFNULL(${NOME_CENTRO_PIX()}, '')` }; },
		nextop_id: { rotulo: 'ID na Nextop', grupo: 'Integrações', tipo: 'numero', sql: 'IFNULL(ct_mvto.NEXTOP_ID, 0)' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integrações', tipo: 'texto', sql: "NULLIF(TRIM(ct_mvto.PROJURIS_ID), '')", ajuda: 'Conta do ProJuris ligada a esta conta. Vazio: sem vínculo.' },
		id_interna: { rotulo: 'ID interna', grupo: 'Integrações', tipo: 'numero', sql: 'IFNULL(ct_mvto.ID_INTERNA, 0)' },

		// Contabilidade
		get conta_contabil() { return { rotulo: 'Conta contábil', grupo: 'Contabilidade', tipo: 'texto', sql: `IFNULL(${NOME_CONTA_CONTABIL()}, '')` }; },
		get historico_recebimento() { return { rotulo: 'Histórico padrão no recebimento', grupo: 'Contabilidade', tipo: 'texto', sql: `IFNULL(${NOME_HISTORICO('LIG_ID_HISTORICO')}, '')` }; },
		get historico_pagamento() { return { rotulo: 'Histórico padrão no pagamento', grupo: 'Contabilidade', tipo: 'texto', sql: `IFNULL(${NOME_HISTORICO('LIG_ID_HISTORICO_PAGAR')}, '')` }; },

		// Vínculos
		get tipos_recebimento() {
			return {
				rotulo: 'Usada em tipo de pagamento/recebimento', grupo: 'Vínculos', tipo: 'sn',
				sql: `IF(EXISTS (SELECT 1 FROM ${TIPOS_REC()} t WHERE t.CONTA = ct_mvto.CODIGO), 'S', 'N')`,
			};
		},
		get colaboradores() {
			return {
				rotulo: 'Colaboradores liberados', grupo: 'Vínculos', tipo: 'numero', sql: COLABORADORES(),
				ajuda: 'Quantidade de colaboradores com a conta liberada em Colaboradores > Contas do colaborador.',
			};
		},
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): conta,
 * bancarios, saldo, situacao e tipo_conta. saldo_conciliado sai pela expressão: a listagem devolve no campo de
 * mesmo nome o saldo calculado pelo período (usado pelos painéis).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		conta: { rotulo: 'Conta / descrição', grupo: 'Identificação', tipo: 'conta', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		get empresa() { return { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', padrao: true, sql: NOME_EMPRESA(), ordem: 'filial' }; },
		bancarios: { rotulo: 'Dados bancários', grupo: 'Dados bancários', tipo: 'bancarios', padrao: true, dado: 'banco', ordem: 'banco' },
		saldo_sistema: { rotulo: 'Saldo do sistema', grupo: 'Saldos', tipo: 'saldo', padrao: true, dado: 'saldo_sistema', ordem: 'saldo_sistema' },
		ativa: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativa', ordem: 'ativa' },

		tipo_conta: { rotulo: 'Tipo de conta', grupo: 'Identificação', tipo: 'tipo_conta', dado: 'tipo_conta', ordem: 'tipo_conta' },
		titular: { rotulo: 'Titular', grupo: 'Identificação', tipo: 'texto', dado: 'titular', ordem: 'titular' },
		get banco_nome() { return { rotulo: 'Banco', grupo: 'Dados bancários', tipo: 'texto', sql: NOME_BANCO() }; },
		agencia: { rotulo: 'Agência', grupo: 'Dados bancários', tipo: 'texto', dado: 'agencia', ordem: 'agencia' },
		numero_conta: { rotulo: 'Número da conta', grupo: 'Dados bancários', tipo: 'texto', dado: 'conta', ordem: 'conta' },
		saldo_conciliado: { rotulo: 'Saldo conciliado', grupo: 'Saldos', tipo: 'saldo', sql: 'ct_mvto.SALDO_CONCILIADO' },
		pendencias: { rotulo: 'Pendências', grupo: 'Saldos', tipo: 'saldo', sql: '(ct_mvto.SALDO_SISTEMA - ct_mvto.SALDO_CONCILIADO)' },
		limite: { rotulo: 'Limite', grupo: 'Saldos', tipo: 'moeda', sql: 'NULLIF(ct_mvto.LIMITE, 0)' },
		get ultimo_movimento() { return { rotulo: 'Último lançamento', grupo: 'Movimento', tipo: 'data', sql: ULTIMO_MOVIMENTO() }; },
		get nao_conciliados() { return { rotulo: 'Lançamentos não conciliados', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${NAO_CONCILIADOS()}, 0)` }; },
		open_finance: { rotulo: 'Open Finance', grupo: 'Integrações', tipo: 'sn', sql: "IF(ct_mvto.OPEN_FINANCE = 1, 'S', 'N')" },
		conciliadora: { rotulo: 'Conciliadora (cartões)', grupo: 'Integrações', tipo: 'sn', sql: CONCILIADORA },
		pix: { rotulo: 'Movimenta Pix', grupo: 'Integrações', tipo: 'sn', sql: sn('ct_mvto.PIX') },
		chave_pix: { rotulo: 'Chave Pix', grupo: 'Integrações', tipo: 'texto', sql: "IFNULL(TRIM(ct_mvto.CHAVE_PIX), '')" },
		get tipos_recebimento() {
			return {
				rotulo: 'Tipos de pagamento/recebimento', grupo: 'Vínculos', tipo: 'texto',
				sql: `(SELECT GROUP_CONCAT(DISTINCT TRIM(t.NOME) ORDER BY t.NOME SEPARATOR ', ') FROM ${TIPOS_REC()} t WHERE t.CONTA = ct_mvto.CODIGO)`,
			};
		},
		get colaboradores() { return { rotulo: 'Colaboradores liberados', grupo: 'Vínculos', tipo: 'numero', sql: `NULLIF(${COLABORADORES()}, 0)` }; },
		codigo_convenio: { rotulo: 'Convênio (cobrança)', grupo: 'Dados bancários', tipo: 'texto', sql: "NULLIF(TRIM(ct_mvto.CODIGOCONVENIO), '')" },
		codigo_carteira: { rotulo: 'Carteira (cobrança)', grupo: 'Dados bancários', tipo: 'texto', sql: "NULLIF(TRIM(ct_mvto.CODIGOCARTEIRA), '')" },
		tipo_carteira: { rotulo: 'Tipo da carteira', grupo: 'Dados bancários', tipo: 'texto', sql: "IF(ct_mvto.TIPOCARTEIRA = 'RG', 'Com registro', 'Sem registro')" },
		ofx_conta: { rotulo: 'ID da conta (OFX)', grupo: 'Dados bancários', tipo: 'texto', sql: "NULLIF(TRIM(ct_mvto.ACCTID), '')" },
		tef: { rotulo: 'TEF', grupo: 'Integrações', tipo: 'sn', sql: "IF(ct_mvto.TEF = 1, 'S', 'N')" },
		gerar_bi: { rotulo: 'Gerar BI', grupo: 'Integrações', tipo: 'sn', sql: sn('ct_mvto.GERAR_BI') },
		valor_automatico: { rotulo: 'Valor pago automático', grupo: 'Integrações', tipo: 'sn', sql: sn('ct_mvto.VLR_AUT') },
		get plano_pix() { return { rotulo: 'Plano financeiro do Pix', grupo: 'Integrações', tipo: 'texto', sql: NOME_PLANO_PIX() }; },
		get centro_pix() { return { rotulo: 'Centro de custo do Pix', grupo: 'Integrações', tipo: 'texto', sql: NOME_CENTRO_PIX() }; },
		nextop_id: { rotulo: 'ID na Nextop', grupo: 'Integrações', tipo: 'numero', sql: 'NULLIF(ct_mvto.NEXTOP_ID, 0)' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integrações', tipo: 'texto', sql: "NULLIF(TRIM(ct_mvto.PROJURIS_ID), '')" },
		get conta_contabil() { return { rotulo: 'Conta contábil', grupo: 'Contabilidade', tipo: 'texto', sql: NOME_CONTA_CONTABIL() }; },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com lançamentos não conciliados', definicao: { op: 'E', itens: [{ campo: 'nao_conciliados', operador: 'maior', valor: 0 }] } },
	{ nome: 'Saldo do sistema negativo', definicao: { op: 'E', itens: [{ campo: 'saldo_sistema', operador: 'menor', valor: 0 }] } },
	{ nome: 'Bancárias sem lançamentos', definicao: { op: 'E', itens: [{ campo: 'tipo_conta', operador: 'em', valor: ['B'] }, { campo: 'tem_movimento', operador: 'nao' }] } },
	{ nome: 'Sem lançamento há mais de 90 dias', definicao: { op: 'E', itens: [{ campo: 'ultimo_movimento', operador: 'mais_de_dias', valor: 90 }] } },
	{ nome: 'Habilitadas no Open Finance', definicao: { op: 'E', itens: [{ campo: 'open_finance', operador: 'sim' }] } },
	{ nome: 'Sem colaborador liberado', definicao: { op: 'E', itens: [{ campo: 'colaboradores', operador: 'igual', valor: 0 }] } },
];

/** Todos os campos valem para quem consulta a tela, menos o código no ProJuris sem a integração ligada (utils/projuris_campo.js). */
async function permitido(req) {
	return require('../../utils/projuris_campo').permitido(req);
}

/** GET /contas_movimento/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [empresas, bancos] = await Promise.all([
			consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(NOME_FANTASIA))) texto
				FROM ${P()}_principal.empresas WHERE 1 = 1 ${condFilial} ORDER BY FILIAL`).catch(() => []),
			// Só os bancos usados em alguma conta que o usuário vê (a lista completa tem centenas)
			consultar(`SELECT DISTINCT b.CODIGO valor, CONCAT(b.CODIGO, ' - ', TRIM(b.NOME)) texto
				FROM ${P()}_publico.bancos b JOIN ${FIN()}.ct_mvto c ON c.BANCO = b.CODIGO
				WHERE b.CODIGO <> '000-0' ${await contasAcesso.condicaoCompleta(req, 'c')} ORDER BY b.NOME`).catch(() => []),
		]);
		const opcoes = {
			filial: empresas, banco: bancos,
			tipo_conta: Object.entries(TIPOS_CONTA).map(([valor, texto]) => ({ valor, texto })),
			tipo_carteira: Object.entries(TIPOS_CARTEIRA).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de contas movimento:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, TIPOS_CONTA };
