const Sequelize = require('sequelize');
const { Op, QueryTypes } = Sequelize;
const PlanoFinanc = require('../../models/financeiro/plano_financeiro');
const PlanoContabil = require('../../models/contabil/plano_contabil');
const PlanoContabilRec = require('../../models/contabil/plano_contabil_receita');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosPlano = require('./plano_financeiro_filtros');
const projuris = require('../../utils/projuris_campo');
const planoContabil = require('../../services/contabil/plano_contabil');
const { LOG: LOG_CONTABIL } = require('../contabil/plano_contabil');
const receitaFederal = require('../../services/contabil/plano_contabil_receita');

// Permissões (Cadastros > Colaboradores > Permissões de Acesso > Aba Financeiro > Cadastros > 064 - Plano financeiro).
// Excluir (064.06, criada pelo SAX Web em scripts_banco/script_financeiro_cadastros.sql): só planos sem nenhuma referência.
const PERMISSAO_NOVO = '064.02';
const PERMISSAO_ALTERAR = '064.03';
const PERMISSAO_EXCLUIR = '064.06';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 064 - Plano financeiro';

const PRI = () => bancoEmpresa.banco('principal');
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} planos financeiros.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'plano_financeiro',
	entidade: 'Plano financeiro',
	rotulos: {
		cod_contabil: 'Código', superior_cod: 'Plano superior', nome: 'Descrição', tipo: 'Tipo (titular/operacional)', tipo_conta: 'Tipo de conta',
		receita_despesa: 'Receita/despesa', plano_contas: 'Plano de contas', total_result: 'Totaliza no relatório de previsão',
		cod_relacional: 'Código relacional', ativo: 'Situação', projuris_id: projuris.ROTULO, conta_receita: 'Conta da Receita Federal',
	},
	ignorar: ['superior', 'id_codigo_contabil', 'receita_id', 'plano_contabil', 'plano_contabil_receita'],
};
const TEXTOS_LOG = {
	tipo: { T: 'Titular', O: 'Operacional' },
	tipo_conta: { A: 'Ativo', P: 'Passivo', R: 'Resultado' },
	receita_despesa: { R: 'Receita', D: 'Despesa' },
	plano_contas: { P: 'Padrão', A: 'Alternativo' },
};
function paraLog(p) {
	if (!p) return p;
	const d = { ...(typeof p.get === 'function' ? p.get({ plain: true }) : p) };
	for (const [campo, textos] of Object.entries(TEXTOS_LOG)) d[campo] = textos[d[campo]] || '';
	d.ativo = d.ativo === 'N' ? 'Inativo' : 'Ativo';
	d.cod_contabil = String(d.cod_contabil || '').trim();
	d.superior_cod = codigoPai(d.cod_contabil) || 'Nenhum (primeiro nível)';
	if (d.cod_relacional === '0') d.cod_relacional = '';
	return d;
}

// Campos aceitos na ordenação (as telas antigas e os modais de busca usam estes nomes)
const ORDENACOES = ['codigo', 'cod_contabil', 'nome', 'ativo', 'tipo', 'tipo_conta', 'data_cadastro'];
const FORMATO_CODIGO = /^\d+(\.\d+)*$/;
const VALORES = {
	tipo: ['O', 'T'],
	tipo_conta: ['A', 'P', 'R'],
	receita_despesa: ['', 'R', 'D'],
	plano_contas: ['P', 'A'],
	ativo: ['S', 'N'],
	total_result: ['S', 'N'],
};
const NOMES_CAMPO = {
	tipo: 'Tipo (titular/operacional)', tipo_conta: 'Tipo de conta', receita_despesa: 'Receita/despesa',
	plano_contas: 'Plano de contas', ativo: 'Situação', total_result: 'Totaliza no relatório de previsão',
};
const NOME_TIPO_CONTA = TEXTOS_LOG.tipo_conta;

function hoje() {
	return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

// Código do plano superior: o código sem o último segmento (01.01.001 -> 01.01)
function codigoPai(codContabil) {
	const partes = String(codContabil || '').split('.');
	return partes.length > 1 ? partes.slice(0, -1).join('.') : '';
}
// O desktop grava em SUPERIOR o nível - 1 (01 = 0, 01.01 = 1...); o pai fica em ID_CONTA_TITULAR
const nivelSuperior = (cod) => String(cod).split('.').length - 1;
const rotulo = (p) => `${String(p.cod_contabil || '').trim()} - ${String(p.nome || '').trim()}`;
const idDe = (p) => Number(helper.verificarDecodificarPk(p.codigo !== undefined ? p.codigo : p)) || 0;

/* Onde o plano é usado (sem chave estrangeira: o desktop grava 0 para "sem plano"). No desktop a coluna CENTRO_CUSTO
 * de ct_pagar, ct_receb, mv_conta, cad_nf, transacoes e cad_forn guarda o plano financeiro (DEPART é o centro de custo).
 * Tabela ou coluna ausente na base do cliente é ignorada (utils/usos). :codigo = ID do plano; :cod = código (01.01.001). */
const USOS = () => {
	const F = FIN();
	const P = PRI();
	const conta = (nome, tabela, colunas) => ({ nome, sql: `SELECT COUNT(*) qtd FROM ${tabela} WHERE ${colunas.map((c) => `${c} = :codigo`).join(' OR ')}` });
	return [
		conta('conta(s) a pagar', `${F}.ct_pagar`, ['CENTRO_CUSTO']),
		conta('conta(s) a receber', `${F}.ct_receb`, ['CENTRO_CUSTO']),
		conta('lançamento(s) de conta', `${F}.mv_conta`, ['CENTRO_CUSTO']),
		conta('rateio(s) de título', `${F}.ct_rateio`, ['PLANO_ID']),
		conta('nota(s) fiscal(is)', `${P}.cad_nf`, ['CENTRO_CUSTO']),
		conta('nota(s) fiscal(is) (espelho)', `${P}.cad_nf_espelho`, ['CENTRO_CUSTO']),
		conta('transação(ões)', `${P}.transacoes`, ['CENTRO_CUSTO']),
		conta('compra(s)', `${P}.cad_comp`, ['PLANO_ID']),
		conta('CT-e(s)', `${P}.cad_cte`, ['LIG_ID_PLANO']),
		conta('venda(s) em aberto', `${P}.venda_aberta`, ['PLANO_FINANCEIRO_ID']),
		conta('condição(ões) de orçamento', `${P}.condicoes_orcamento`, ['PLANO_FINANCEIRO_ID']),
		conta('parcela(s) de produto das condições de orçamento', `${P}.parcela_produto_condicoes_orca`, ['PLANO_FINANCEIRO_ID']),
		conta('parcela(s) de serviço das condições de orçamento', `${P}.parcela_servico_condicoes_orca`, ['PLANO_FINANCEIRO_ID']),
		conta('pré-nota(s) de serviço', `${P}.prenota_servico`, ['LIG_ID_PLANOFINANCEIRO']),
		conta('parcela(s) de locação', `${P}.ordens_locacao_parcelas`, ['LIG_ID_PLANO_FINANCEIRO']),
		conta('extra(s) de locação', `${P}.locacao_extras`, ['LIG_ID_PLANO_FINANCEIRO']),
		conta('ordem(ns) de chamada de capital do Shopping', `${P}.shp_ordens_chamadacap`, ['ID_PLANO']),
		conta('contrato(s) administrativo(s)', `${P}.ordens_contrato_adm`, ['LIG_ID_PLANO_FINANCEIRO']),
		conta('tipo(s) de pagamento/recebimento', `${F}.tip_rece`, ['PLANO_TAR', 'PLANO_FINANCEIRO_JUROS_ID', 'PLANO_FINANCEIRO_MULTA_ID', 'PLANO_FINANCEIRO_DESCONTO_ID']),
		conta('conta(s) movimento (Pix/conciliadora)', `${F}.ct_mvto`, ['ID_PLANOFINANCEIRO_PIX', 'PLANO_FINANCEIR_CONCILIADORA_ID', 'PLANO_ANTECIPA_CONCILIADORA_ID']),
		conta('antecipação(ões) de cartão', `${F}.antec_cartao`, ['PLANO_DINHEIRO', 'PLANO_TARIFA', 'PLANO_TARIFA_DESMEMBRAMENTO']),
		conta('depósito(s)', `${F}.depositos`, ['PLANO_CONTA']),
		conta('fornecedor(es)', 'cad_forn', ['CENTRO_CUSTO']),
		conta('fornecedor(es) (split)', 'cad_forn', ['PLANO_FINANCEIRO_SPLIT_ID']),
		conta('cliente(s)', 'cad_clie', ['LIG_ID_PLANO_FINANCEIRO']),
		conta('colaborador(es) (comissão)', 'cad_vend', ['COMISSAO_PLANO_CONTAS_ID']),
		conta('lançamento(s) de comissão de marketplace', `${P}.tipo_lancamento_comis_marketplace`, ['PLANO_FINANCEIRO_ID']),
		conta('liberação(ões) da MaestriaTech API (pedido de compra)', `${P}.parametro_api_sax_pedido_compra`, ['PLANO_FINANCEIRO_ID', 'PLANO_FINANCEIRO_VENDA_ID']),
		conta('conciliação(ões) de marketplace', `${P}.conciliacao_financeiro_marketplace`, ['PLANO_FINANCEIRO_FRETE_ID', 'PLANO_FINANCEIRO_CANC_LOJA_ID', 'PLANO_FINANCEIRO_DEVOLUCAO_ID',
			'PLANO_FINANCEIRO_RESS_COMISS_ID', 'PLANO_FINANCEIRO_RESSARCIMEN_ID', 'PLANO_FINANCEIRO_DESCONTO_ID', 'PLANO_FINANCEIRO_TARIFAS_ID', 'PLANO_FINANCEIRO_COMISSAO_ID', 'PLANO_FINANCEIRO_BAIXA_ID']),
		conta('parâmetro(s) da empresa', `${P}.empresas`, ['PLANO_CHAMADACAP_ID', 'PLANO_MAGALU_FULFILL_PRECODE_ID', 'PLANO_B2W_FULFILL_PRECODE_ID', 'PLANO_ML_FULFILL_PRECODE_ID',
			'PLANO_FIN_JUROS_CARTAO_ARQUIVO', 'PLANO_FIN_DINHEIRO_CARTAO_ARQ']),
		conta('integração(ões) (Demander)', `${P}.faturamento_pedido_demander`, ['PLANO_FINANCEIRO_ID']),
		conta('integração(ões) (Estoca)', `${P}.faturamento_pedido_estoca`, ['PLANO_FINANCEIRO_ID']),
		conta('integração(ões) (Plug4Market)', `${P}.faturamento_pedido_plug4market`, ['PLANO_FINANCEIRO_ID']),
		conta('integração(ões) (VTEX)', `${P}.faturamento_pedido_vtex`, ['PLANO_FINANCEIRO_ID']),
		conta('integração(ões) (Correios)', `${P}.integracao_cliente_correio_api`, ['PLANO_FINANCEIRO_ID']),
		conta('integração(ões) (Increazy)', `${P}.integracao_increazy`, ['PLANO_FINANCEIRO_CREDITO_ORCAMENTO_ID']),
		conta('integração(ões) (AnyMarket)', `${P}.integracao_anymarket`, ['PLANO_MAGALU_FULFILLMENT_ID']),
		{ nome: 'bloco(s) de modelo de DRE', sql: `SELECT COUNT(*) qtd FROM ${F}.dre_modelo_bloco_conta WHERE PLANO_ID = :codigo` },
	];
};
// Uso nos lotes contábeis: com o plano contábil idêntico, as contas dos lançamentos são as do plano financeiro
const USOS_CONTABEIS = () => {
	const P = PRI();
	return [
		{ nome: 'lançamento(s) contábil(eis)', sql: `SELECT COUNT(*) qtd FROM ${P}.contabil_lote_mvto WHERE LIG_ID_DEBITO = :codigo OR LIG_ID_CREDITO = :codigo` },
		{ nome: 'lote(s) contábil(eis) (conta do lote)', sql: `SELECT COUNT(*) qtd FROM ${P}.contabil_lote WHERE CONTA_DEBITO = :codigo OR CONTA_CREDITO = :codigo` },
		{ nome: 'saldo(s) contábil(eis) apurado(s)', sql: `SELECT COUNT(*) qtd FROM ${P}.contabil_saldos WHERE LIG_ID_CONTA = :codigo` },
	];
};

/** Log das contas copiadas para o plano contábil (plano idêntico). */
async function registrarCopiaContabil(req, copia) {
	if (!copia) return;
	const linhas = planoContabil.logsDaCopia(copia.plano, 'cópia do plano financeiro').map((l) => ({ ...LOG_CONTABIL, ...l }));
	if (linhas.length) await auditoria.registrarLote(req, linhas);
}
/** Conta que não pôde ser copiada para o plano contábil (conflito de código): aviso na resposta, a gravação vale. */
const avisoContabil = (copia) => (copia && copia.avisos.length ? { aviso_contabil: copia.avisos.join(' ') } : {});
/** Vínculo com o plano contábil gravado pela cópia (o registro lido antes ainda não o tem). */
const vinculoContabil = (copia, id) => {
	const ligada = copia ? copia.plano.ligar.find((l) => Number(l.codigo) === Number(id)) : null;
	return ligada ? { id_codigo_contabil: ligada.para } : {};
};

// Lançamentos (para o aviso ao trocar o superior ou o código)
const LANCAMENTOS = () => USOS().slice(0, 3);

/** Planos abaixo de um código (todos os níveis), do mais alto para o mais baixo. */
async function descendentes(cod, transaction) {
	return consultar(`SELECT CODIGO codigo, COD_CONTABIL cod_contabil, NOME nome, TIPO_CONTA tipo_conta
		FROM ${PRI()}.plano_financeiro WHERE COD_CONTABIL LIKE :prefixo ORDER BY LENGTH(COD_CONTABIL), COD_CONTABIL`,
	{ prefixo: `${String(cod).replace(/[\\%_]/g, '\\$&')}.%` }, transaction);
}

async function planoPorCodigo(cod) {
	const [p] = await consultar(`SELECT CODIGO codigo, COD_CONTABIL cod_contabil, NOME nome, TIPO tipo, TIPO_CONTA tipo_conta, ATIVO ativo
		FROM ${PRI()}.plano_financeiro WHERE COD_CONTABIL = :cod LIMIT 1`, { cod });
	return p || null;
}

/**
 * Valida e normaliza o corpo. Na edição, cod_contabil troca o código e/ou o plano superior (o superior é o código
 * sem o último segmento), mantendo o mesmo ID (CODIGO), ao qual os lançamentos estão ligados.
 * Devolve { dados, problemas, mudanca } — mudanca: { de, para, descendentes, superior } quando o código muda.
 */
async function montarDados(body, criando, atual = null) {
	const dados = {};
	const problemas = [];
	let mudanca = null;
	const valorFinal = (campo) => (dados[campo] !== undefined ? dados[campo] : atual ? atual[campo] : undefined);

	if (criando || body.nome !== undefined) {
		const nome = String(body.nome || '').trim().replace(/\s+/g, ' ');
		if (!nome) problemas.push('Informe a descrição do plano');
		else if (nome.length > 50) problemas.push('Descrição do plano deve ter no máximo 50 caracteres');
		dados.nome = nome;
	}

	for (const [campo, permitidos] of Object.entries(VALORES)) {
		if (body[campo] === undefined) continue;
		const valor = body[campo] === null ? '' : String(body[campo]);
		if (!permitidos.includes(valor)) problemas.push(`${NOMES_CAMPO[campo]} inválido`);
		dados[campo] = valor;
	}

	if (body.cod_relacional !== undefined) {
		const relacional = String(body.cod_relacional || '').trim();
		if (relacional.length > 20) problemas.push('Código relacional deve ter no máximo 20 caracteres');
		dados.cod_relacional = relacional || '0';
	}

	// Código e plano superior
	const codAtual = atual ? String(atual.cod_contabil || '').trim() : '';
	const codNovo = body.cod_contabil !== undefined ? String(body.cod_contabil || '').trim() : codAtual;
	let superior = null;
	if (criando || codNovo !== codAtual) {
		if (!codNovo) problemas.push('Informe o código do plano');
		else if (!FORMATO_CODIGO.test(codNovo) || codNovo.length > 50) problemas.push('Código do plano deve ter só números separados por ponto (ex.: 01.01.001)');
		else {
			const codPai = codigoPai(codNovo);
			const [repetido] = await consultar(`SELECT CODIGO codigo, NOME nome FROM ${PRI()}.plano_financeiro WHERE COD_CONTABIL = :cod AND CODIGO <> :id LIMIT 1`,
				{ cod: codNovo, id: atual ? idDe(atual) : 0 });
			if (repetido) problemas.push(`Já existe o plano ${codNovo} - ${String(repetido.nome || '').trim()}; o código não pode repetir`);
			// Sem ciclo: o novo superior não pode ser a própria conta nem uma conta abaixo dela
			if (codAtual && (codPai === codAtual || codPai.startsWith(`${codAtual}.`))) {
				problemas.push(`O plano superior não pode ser o próprio plano ${codAtual} nem um plano abaixo dele`);
			} else if (codPai) {
				superior = await planoPorCodigo(codPai);
				if (!superior) problemas.push(`O plano superior ${codPai} não existe; cadastre-o antes (o código ${codNovo} fica abaixo de ${codPai})`);
				else if (superior.tipo !== 'T') problemas.push(`O plano superior ${rotulo(superior)} é operacional; só um plano titular pode ter planos abaixo (altere-o para titular antes)`);
				else if (superior.ativo === 'N') problemas.push(`O plano superior ${rotulo(superior)} está inativo`);
			}
		}
		dados.cod_contabil = codNovo;
		dados.superior = codNovo ? nivelSuperior(codNovo) : 0;
		if (!criando) mudanca = { de: codAtual, para: codNovo, superiorMudou: codigoPai(codNovo) !== codigoPai(codAtual), superior, descendentes: [] };
	}

	// Natureza herdada do superior (como no desktop): na inclusão e ao trocar de superior, o tipo de conta é o do superior
	const tipoContaFinal = valorFinal('tipo_conta');
	if (superior && (criando || (mudanca && mudanca.superiorMudou)) && tipoContaFinal && superior.tipo_conta !== tipoContaFinal) {
		problemas.push(`O tipo de conta deve ser o mesmo do plano superior ${rotulo(superior)} (${NOME_TIPO_CONTA[superior.tipo_conta] || superior.tipo_conta})`);
	}

	// Receita/despesa só em conta de Resultado (como no desktop, que limpa o campo em Ativo e Passivo)
	const rdFinal = String(valorFinal('receita_despesa') || '');
	if ((criando || body.tipo_conta !== undefined || body.receita_despesa !== undefined) && ['A', 'P'].includes(tipoContaFinal) && rdFinal) {
		problemas.push(`Receita/despesa só pode ser informada em conta de Resultado; com tipo de conta ${NOME_TIPO_CONTA[tipoContaFinal]}, deixe Receita/despesa em branco`);
	}
	// Em conta de Resultado, Receita ou Despesa é obrigatório (é o que os painéis de caixa e competência somam)
	if ((criando || body.tipo_conta !== undefined || body.receita_despesa !== undefined) && tipoContaFinal === 'R' && !['R', 'D'].includes(rdFinal)) {
		problemas.push('Em conta de Resultado, informe se é Receita ou Despesa');
	}

	// Parâmetro do sistema VALIDAR_CODIGO_RELACIONAL_FINANCEIRO: plano operacional exige o código relacional (como o desktop)
	const tipoFinal = valorFinal('tipo');
	const relacionalFinal = valorFinal('cod_relacional');
	if (tipoFinal === 'O' && (!relacionalFinal || String(relacionalFinal).trim() === '0') && (criando || body.cod_relacional !== undefined || body.tipo !== undefined)) {
		const [p] = await consultar(`SELECT VALIDAR_CODIGO_RELACIONAL_FINANCEIRO v FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
		if (p && String(p.v).toUpperCase() === 'S') problemas.push('Favor informar o código relacional (obrigatório nos planos operacionais pelo parâmetro do sistema)');
	}

	if (!criando) {
		const id = idDe(atual);
		// Titular x operacional (desktop: "Alterar esta conta para Titular" bloqueia conta com lançamentos)
		if (dados.tipo !== undefined && dados.tipo !== atual.tipo) {
			if (dados.tipo === 'O' && (await descendentes(codAtual)).length) problemas.push('Este plano tem planos abaixo dele; só um plano titular pode ter planos abaixo');
			if (dados.tipo === 'T') {
				const usos = await emUso(LANCAMENTOS(), { codigo: id });
				if (usos.length) problemas.push(`Este plano tem lançamentos (${usos.join(', ')}); plano titular não recebe lançamentos`);
			}
		}

		// Planos abaixo mudam junto (mesmo ID); o novo código de cada um não pode existir fora deste ramo
		if (mudanca && !problemas.length) {
			mudanca.descendentes = (await descendentes(codAtual)).map((d) => ({ ...d, novo: codNovo + String(d.cod_contabil).trim().slice(codAtual.length) }));
			if (mudanca.descendentes.length) {
				const novos = mudanca.descendentes.map((d) => d.novo);
				const ids = [id, ...mudanca.descendentes.map((d) => Number(d.codigo))];
				const conflitos = await consultar(`SELECT COD_CONTABIL cod FROM ${PRI()}.plano_financeiro WHERE COD_CONTABIL IN (:novos) AND CODIGO NOT IN (:ids)`, { novos, ids });
				if (conflitos.length) problemas.push(`Os planos abaixo não podem ir para os novos códigos, que já existem: ${conflitos.map((c) => c.cod).join(', ')}`);
				if (mudanca.superiorMudou && superior) {
					const diferentes = mudanca.descendentes.filter((d) => d.tipo_conta !== superior.tipo_conta);
					if (diferentes.length) problemas.push(`Planos abaixo com tipo de conta diferente do novo superior (${NOME_TIPO_CONTA[superior.tipo_conta]}): ${diferentes.slice(0, 10).map(rotulo).join(', ')}`);
				}
				if (body.levar_subplanos !== true && body.levar_subplanos !== 'S') {
					problemas.push(`Este plano tem ${mudanca.descendentes.length} plano(s) abaixo dele, que passam a ficar abaixo de ${codNovo}; confirme que eles mudam junto`);
				}
			}
		}
	}

	// Conta do plano referencial da Receita Federal: só analítica (o SPED não aceita conta sintética); vazio, 0 ou null limpam
	if (body.receita_id !== undefined) {
		const conta = await receitaFederal.validarContaReceita(body.receita_id);
		if (conta.problema) problemas.push(conta.problema);
		else dados.receita_id = conta.id;
	}

	const pj = projuris.doCorpo(body, 'texto');
	if (pj.problema) problemas.push(pj.problema);

	return { dados, problemas, mudanca, projuris: pj };
}

// Plano de contas do ProJuris (aba ProJuris do desktop): fora do model, ver utils/projuris_campo.js
const lerProjuris = (codigo, transaction) => projuris.ler(principal, `${PRI()}.plano_financeiro`, 'CODIGO', codigo, transaction);
const gravarProjuris = (codigo, valor, transaction) => projuris.gravar(principal, `${PRI()}.plano_financeiro`, 'CODIGO', codigo, valor, transaction);

/** Atualiza ID_CONTA_TITULAR (código do pai, como grava o desktop) dos planos informados; coluna ausente é ignorada. */
async function acertarTitular(ids, transaction) {
	if (!ids.length) return;
	try {
		await principal.query(`UPDATE ${PRI()}.plano_financeiro p
			LEFT JOIN ${PRI()}.plano_financeiro t ON t.COD_CONTABIL = IF(LOCATE('.', p.COD_CONTABIL) > 0, SUBSTRING(p.COD_CONTABIL, 1, LENGTH(p.COD_CONTABIL) - LOCATE('.', REVERSE(p.COD_CONTABIL))), NULL)
			SET p.ID_CONTA_TITULAR = COALESCE(t.CODIGO, 0) WHERE p.CODIGO IN (:ids)`, { replacements: { ids }, transaction });
	} catch (erro) {
		if (!(erro && erro.original && erro.original.code === 'ER_BAD_FIELD_ERROR')) throw erro;
	}
}


module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const offset = q.offset !== undefined ? parseInt(q.offset) || 0 : 0;
		const limit = q.limit !== undefined ? parseInt(q.limit) : 100;

		let campo = 'codigo';
		let ordem = 'desc';
		if (q.ordem) {
			try {
				const reqOrdem = JSON.parse(q.ordem);
				if (reqOrdem[0] && ORDENACOES.includes(reqOrdem[0].campo)) campo = reqOrdem[0].campo;
				if (reqOrdem[0] && ['asc', 'desc'].includes(String(reqOrdem[0].ordem).toLowerCase())) ordem = reqOrdem[0].ordem;
			} catch (e) { /* ordem inválida: usa a padrão */ }
		}

		// Mesma busca de antes (usada pelos modais de busca de outras telas): ID, início do código contábil ou parte do nome
		const where = [];
		if (q.texto) {
			const texto = String(q.texto).trim();
			where.push({ [Op.or]: {
				codigo: { [Op.like]: `%${helper.verificarDecodificarPk(texto)}%` },
				cod_contabil: { [Op.like]: `${texto}%` },
				nome: { [Op.like]: `%${texto}%` },
			} });
		}
		if (q.data_inicial) where.push({ data_cadastro: { [Op.gte]: `${q.data_inicial}` } });
		if (q.data_final) where.push({ data_cadastro: { [Op.lte]: `${q.data_final}` } });
		for (const campoFiltro of ['ativo', 'tipo', 'tipo_conta', 'plano_contas']) {
			if (q[campoFiltro] && VALORES[campoFiltro].includes(q[campoFiltro])) where.push({ [campoFiltro]: q[campoFiltro] });
		}

		// Movimento só das empresas liberadas para o usuário (Colaboradores > Liberação de filial)
		const filial = q.avancado || q.colunas ? { x: await filiais.condicao(req, 'x.FILIAL'), c: await filiais.condicao(req, 'c.FILIAL') } : undefined;

		// Filtro avançado (JSON, catálogo em ./plano_financeiro_filtros.js)
		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, filtrosPlano.campos(filial), { permitido: await filtrosPlano.permitido(req) });
				if (compilado.sql) where.push({ [Op.and]: Sequelize.literal(sqlComValores(compilado, (v) => PlanoFinanc.sequelize.escape(v))) });
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const total = await PlanoFinanc.count({ where: { [Op.and]: where } });
		if (q.somente_total === '1') return res.json({ total });

		// Colunas escolhidas na grid que não são atributos do cadastro (devolvidas como col_<chave>)
		const catalogo = filtrosPlano.colunas(filial);
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, await filtrosPlano.permitido(req)).filter((c) => catalogo[c].sql) : [];

		const opcoes = { where: { [Op.and]: where }, order: [[campo, ordem]] };
		if (extras.length) opcoes.attributes = { include: extras.map((c) => [Sequelize.literal(catalogo[c].sql), `col_${c}`]) };
		if (limit !== -1) Object.assign(opcoes, { offset, limit });

		const planos = await PlanoFinanc.findAll(opcoes);
		res.json({ total, data: planos });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** GET /plano_financeiro/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosPlano.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		const plano = await PlanoFinanc.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, include: [{ model: PlanoContabil }, { model: PlanoContabilRec, as: 'plano_contabil_receita' }] });
		if (!plano) return res.status(404).json({ message: `Plano financeiro ${req.params.id} não encontrado.` });
		const cod = String(plano.cod_contabil || '').trim();
		// Lançamentos e planos abaixo: o cadastro avisa quantos ficam ligados ao trocar o superior ou o código
		const [lancamentos, abaixo] = await Promise.all([emUso(LANCAMENTOS(), { codigo: idDe(plano) }), descendentes(cod)]);
		res.json({ ...plano.toJSON(), projuris_id: await lerProjuris(idDe(plano)), lancamentos, qtd_descendentes: abaixo.length });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (064.02)');

	const body = { ...(req.body || {}) };
	// Valores iniciais antes da validação (o tipo de conta e receita/despesa entram nas regras)
	body.tipo_conta = body.tipo_conta || 'A';
	if (body.receita_despesa === undefined || body.receita_despesa === null) body.receita_despesa = '';
	const { dados, problemas, projuris: pj } = await montarDados(body, true);
	if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

	try {
		dados.ativo = dados.ativo || 'S';
		dados.tipo = dados.tipo || 'O';
		dados.plano_contas = dados.plano_contas || 'P';
		dados.total_result = dados.total_result || 'S';
		dados.data_cadastro = hoje();
		let copia = null;
		const plano = await principal.transaction(async (transaction) => {
			const novo = await PlanoFinanc.create(dados, { transaction });
			await acertarTitular([idDe(novo)], transaction);
			// Plano contábil idêntico (desktop: IncluirNoPlanoContabilIdentico): a conta nova também vai para o plano contábil
			copia = await planoContabil.copiarDoFinanceiro([idDe(novo)], transaction);
			if (pj.veio && pj.valor !== null) await gravarProjuris(idDe(novo), pj.valor, transaction);
			return novo;
		});
		await auditoria.registrar(req, {
			...LOG, registroId: idDe(plano), acao: 'I', descricao: rotulo(plano),
			depois: { ...paraLog(plano), projuris_id: pj.valor, conta_receita: await receitaFederal.textoContaReceita(plano.receita_id) },
		});
		await registrarCopiaContabil(req, copia);
		res.json({ ...plano.toJSON(), ...vinculoContabil(copia, idDe(plano)), ...avisoContabil(copia) });
	} catch (erro) {
		if (erro && erro.name === 'SequelizeUniqueConstraintError') {
			return res.status(422).json({ message: `Já existe um plano com o código ${dados.cod_contabil}` });
		}
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (064.03)');

	try {
		const plano = await PlanoFinanc.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
		if (!plano) return res.status(404).json({ message: `Plano financeiro ${req.params.id} não encontrado.` });
		const id = idDe(plano);

		const { dados, problemas, mudanca, projuris: pj } = await montarDados(req.body || {}, false, plano.toJSON());
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

		// Lê antes de gravar para o log ter o "antes"
		const projurisAntes = await lerProjuris(id);
		const antes = { ...paraLog(plano), projuris_id: projurisAntes, conta_receita: await receitaFederal.textoContaReceita(plano.receita_id) };
		let copia = null;
		await principal.transaction(async (transaction) => {
			await plano.update(dados, { transaction });
			if (pj.veio) await gravarProjuris(id, pj.valor, transaction);
			if (mudanca) {
				// Planos abaixo: mesmo ID, código com o novo início e o nível recalculado
				for (const d of mudanca.descendentes) {
					await principal.query(`UPDATE ${PRI()}.plano_financeiro SET COD_CONTABIL = :novo, SUPERIOR = :nivel WHERE CODIGO = :codigo`,
						{ replacements: { novo: d.novo, nivel: nivelSuperior(d.novo), codigo: d.codigo }, transaction });
				}
				await acertarTitular([id, ...mudanca.descendentes.map((d) => Number(d.codigo))], transaction);
				// Modelos de DRE guardam o código interno do plano (PLANO_ID): a troca do código contábil não os afeta
			}
			// Plano contábil idêntico (desktop: AtualizarNoPlanoContabilIdentico): a alteração também vai para o plano contábil
			copia = await planoContabil.copiarDoFinanceiro([id, ...(mudanca ? mudanca.descendentes.map((d) => Number(d.codigo)) : [])], transaction);
		});

		const motivo = mudanca ? ` (código ${mudanca.de} → ${mudanca.para})` : '';
		await auditoria.registrar(req, {
			...LOG, registroId: id, acao: 'A', antes, descricao: rotulo(plano) + motivo,
			depois: { ...paraLog(plano), projuris_id: pj.veio ? pj.valor : projurisAntes, conta_receita: await receitaFederal.textoContaReceita(plano.receita_id) },
		});
		if (mudanca) {
			for (const d of mudanca.descendentes) {
				const de = String(d.cod_contabil).trim();
				await auditoria.registrar(req, {
					...LOG, registroId: Number(d.codigo), acao: 'A',
					antes: { cod_contabil: de, superior_cod: codigoPai(de) }, depois: { cod_contabil: d.novo, superior_cod: codigoPai(d.novo) },
					descricao: `${d.novo} - ${String(d.nome || '').trim()} (acompanhou o plano superior ${mudanca.de} → ${mudanca.para})`,
				});
			}
		}
		await registrarCopiaContabil(req, copia);
		res.json({ ...plano.toJSON(), ...vinculoContabil(copia, id), descendentes_movidos: mudanca ? mudanca.descendentes.length : 0, ...avisoContabil(copia) });
	} catch (erro) {
		if (erro && erro.name === 'SequelizeUniqueConstraintError') {
			return res.status(422).json({ message: 'Já existe um plano com um dos novos códigos; nada foi gravado.' });
		}
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** DELETE /plano_financeiro/:ids — tudo ou nada: com algum plano em uso ou com planos abaixo, nenhum é excluído (409). */
module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (064.06)');
	try {
		const ids = [...new Set(String(req.params.id || '').split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
		const planos = ids.length ? await PlanoFinanc.findAll({ where: { codigo: { [Op.in]: ids } } }) : [];
		if (!planos.length) return res.status(404).json({ message: 'Plano financeiro não encontrado.' });

		const selecionados = new Set(planos.map(idDe));
		// Com o plano contábil idêntico, os lançamentos e lotes contábeis usam o código do plano financeiro
		const usosContabeis = await planoContabil.planoIdentico() ? USOS_CONTABEIS() : [];
		const bloqueados = [];
		for (const plano of planos) {
			const cod = String(plano.cod_contabil || '').trim();
			const motivos = [];
			// Planos abaixo que não estão entre os selecionados ficariam sem o superior
			const abaixo = (await descendentes(cod)).filter((d) => !selecionados.has(Number(d.codigo)));
			if (abaixo.length) motivos.push(`${abaixo.length} plano(s) abaixo dele`);
			motivos.push(...await emUso([...USOS(), ...usosContabeis], { codigo: idDe(plano), cod }));
			if (motivos.length) bloqueados.push(`${rotulo(plano)}: ${motivos.join(', ')}`);
		}
		if (bloqueados.length) {
			const nenhum = planos.length > 1 ? ' Nenhum dos selecionados foi excluído.' : '';
			return res.status(409).json({ message: `Plano financeiro em uso ou com planos abaixo não pode ser excluído; desmarque-o ou inative o cadastro.${nenhum} ${bloqueados.join('; ')}`, bloqueados });
		}

		const antes = planos.map((p) => ({ id: idDe(p), dados: paraLog(p), descricao: rotulo(p) }));
		let copia = null;
		await principal.transaction(async (transaction) => {
			await PlanoFinanc.destroy({ where: { codigo: { [Op.in]: antes.map((a) => a.id) } }, transaction });
			// Plano contábil idêntico: a cópia sai junto, se não estiver em uso (parâmetros, saldos...)
			copia = await planoContabil.excluirCopiaDoFinanceiro(antes.map((a) => a.id), transaction);
		});
		for (const a of antes) await auditoria.registrar(req, { ...LOG, registroId: a.id, acao: 'E', antes: a.dados, descricao: a.descricao });
		if (copia && copia.excluidas.length) {
			await auditoria.registrarLote(req, copia.excluidas.map((c) => ({ ...LOG_CONTABIL, registroId: Number(c.codigo), acao: 'E', antes: { cod_contabil: c.cod, nome: String(c.nome || '').trim() }, descricao: `${c.cod} - ${String(c.nome || '').trim()} (excluída junto com o plano financeiro)` })));
		}
		res.json({ message: `${antes.length} plano(s) financeiro(s) excluído(s).` });
	} catch (erro) {
		const tabela = referenciaBloqueada(erro);
		if (tabela) return res.status(409).json({ message: `O plano financeiro não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro. Nada foi excluído.` });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};
