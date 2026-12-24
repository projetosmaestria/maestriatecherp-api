const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');

/*
 * Parâmetros e liberações do SAX desktop (VENDAS/NF.pas) que valem na nota de entrada (docs/nota_entrada/09_parametros.md):
 *   regras(req)                          o que a tela precisa saber (GET /faturamentos/entrada/parametros)
 *   codigos(req)                         código do produto escolhido em COD_PROD_COMPRA (GET /faturamentos/entrada/codigos)
 *   conferirFornecedor(req, codigo)      lista de fornecedores do colaborador (FORNECEDOR_COLABORADOR): '' ou a mensagem
 *   conferirSetor(req, setor)            setor existente, ativo e liberado ao usuário: '' ou a mensagem
 *   dataEntrada({ informada, ... })      data de entrada do corpo: { data, erro, exigePermissao }
 */

const P = () => bancoEmpresa.prefixo();
const sim = (v) => String(v || '').trim().toUpperCase() === 'S';
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const PERMISSAO_SETOR = '050.08'; // Selecionar setor de filial distinta da venda/faturamento
const COLUNA_CODIGO = { 1: 'NUM_FABRICANTE', 2: 'NUM_ORIGINAL', 3: 'OUTRO_COD' };
const MAXIMO_CODIGOS = 1000;

async function parametros() {
	const [p] = await consultar(`SELECT AGRUPA_PRODUTOS_VENDA agrupa, SETOR_ESTOQU_FILIAL_SELECIONADA setor, COD_PROD_COMPRA codigo FROM ${P()}_principal.parametros LIMIT 1`);
	return p || {};
}

async function regras(req) {
	const p = await parametros();
	return {
		agrupar_repetido: sim(p.agrupa),
		setor_da_empresa: sim(p.setor) && !(await helper.verificarPermissao(PERMISSAO_SETOR, req.userId)),
		codigo_produto: COLUNA_CODIGO[Number(p.codigo)] ? Number(p.codigo) : 0,
	};
}

/** { produto: código exibido } dos produtos com o código escolhido preenchido; com o código do produto (0), vazio. */
async function codigos(req) {
	const ids = [...new Set(String(req.query.produtos || '').split(',').map(Number).filter((c) => Number.isInteger(c) && c > 0))].slice(0, MAXIMO_CODIGOS);
	const coluna = ids.length ? COLUNA_CODIGO[Number((await parametros()).codigo)] : null;
	if (!coluna) return {};
	const linhas = await consultar(`SELECT CODIGO codigo, TRIM(${coluna}) exibido FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:ids) AND TRIM(IFNULL(${coluna}, '')) <> ''`, { ids });
	return Object.fromEntries(linhas.map((l) => [l.codigo, l.exibido]));
}

async function conferirFornecedor(req, codigo) {
	if (!req || await fornecedorColaborador.liberado(req, codigo)) return '';
	return `O fornecedor ${codigo} está fora da sua lista de fornecedores (Cadastros > Colaboradores > Lista de fornecedores, no MaestriaTech desktop).`;
}

/** Quem não tem setor vinculado, supervisor, acesso restrito e quem tem a 050.08 usam qualquer setor ativo. */
async function conferirSetor(req, setor) {
	const [s] = await consultar(`SELECT CODIGO, ATIVO ativo, TRIM(NOME) nome FROM ${P()}_principal.setores WHERE CODIGO = :setor`, { setor });
	if (!s) return `Setor de estoque ${setor} não encontrado.`;
	const nome = s.nome ? `${setor} - ${s.nome}` : String(setor);
	if (String(s.ativo || '').trim().toUpperCase() === 'N') return `O setor de estoque ${nome} está inativo.`;
	if (!req) return '';
	if (req.restrito || helper.ehSupervisor(req.supervisor)) return '';
	const vinculados = await consultar(`SELECT COD_SETOR setor FROM ${P()}_publico.setores_vendedor WHERE VENDEDOR = :u`, { u: Number(req.userId) || 0 });
	if (!vinculados.length || vinculados.some((v) => Number(v.setor) === Number(setor))) return '';
	if (await helper.verificarPermissao(PERMISSAO_SETOR, req.userId)) return '';
	return `O setor de estoque ${nome} não está liberado para você (Cadastros > Colaboradores > Setores).`;
}

/**
 * Data de entrada (DATA_SAIDA_ENTRADA) da nota de entrada: até hoje; diferente de hoje pede a 032.03. O aplicativo não tem
 * o campo e manda a data do aparelho: sem a permissão vale a de hoje, para a virada do dia ou o fuso não barrar a nota.
 */
function dataEntrada({ informada, hoje, entrada, permitido, origemApp }) {
	const data = informada || hoje;
	if (!entrada || data === hoje) return { data, erro: '', exigePermissao: false };
	if (origemApp && (!permitido || data > hoje)) return { data: hoje, erro: '', exigePermissao: false };
	if (data > hoje) return { data, erro: 'A data de entrada não pode ser maior que a data de hoje.', exigePermissao: false };
	return { data, erro: '', exigePermissao: !permitido };
}

module.exports = { regras, codigos, conferirFornecedor, conferirSetor, dataEntrada };
