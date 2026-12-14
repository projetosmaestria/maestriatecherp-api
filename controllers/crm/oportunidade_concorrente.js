const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const regras = require('./oportunidade_regras');

/*
 * Concorrentes da oportunidade do CRM (aba "Concorrentes" do cadastro de oportunidade do SAX desktop,
 * TFRM_CadastroOportunidadeAbas): tabela crm_oportunidade_concorrencia do banco principal, com o concorrente e o valor
 * da proposta dele. Lida e gravada pela aba da oportunidade (Etapa 3 do CRM no SAX Web).
 *
 * Regras do desktop mantidas: o mesmo concorrente não entra duas vezes; gravar é alterar a oportunidade (190.03).
 * Novidades da web: valor da proposta de zero para cima, concorrente que não existe recusado (422), a lista inteira
 * gravada de uma vez (as linhas que ficam guardam a data de inclusão) e a diferença de cada proposta para o total da
 * oportunidade (produtos + serviços, como o desktop calcula). A mudança vai para o histórico da oportunidade.
 *
 * A oportunidade segue a empresa da estratégia dela: de empresa não liberada ao usuário responde 404 (sem estratégia,
 * vale para todos).
 */

const PRI = bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const VALOR_MAXIMO = 99999999.99; // decimal(10,2)

/** Oportunidade (código, descrição e total), ou null se não existe ou é de empresa não liberada ao usuário. */
async function oportunidade(req, id, transaction) {
	const condicao = await filiais.condicao(req, 'est.LIG_ID_EMPRESA');
	const [op] = await consultar(`SELECT o.ID_OPORTUNIDADE codigo, TRIM(COALESCE(o.DESCRICAO, '')) descricao,
			ROUND(COALESCE((SELECT SUM((p.QUANTIDADE * p.VALOR_UNITARIO) - p.VALOR_DESCONTO) FROM ${PRI}.crm_oportunidade_produto p WHERE p.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE), 0)
				+ COALESCE((SELECT SUM(s.VALOR_UNITARIO - s.VALOR_DESCONTO) FROM ${PRI}.crm_oportunidade_servico s WHERE s.LIG_ID_OPORTUNIDADE = o.ID_OPORTUNIDADE), 0), 2) total
		FROM ${PRI}.crm_oportunidade o LEFT JOIN ${PRI}.crm_estrategia est ON est.ID_ESTRATEGIA = o.LIG_ID_ESTRATEGIA
		WHERE o.ID_OPORTUNIDADE = :id${condicao ? ` AND (est.ID_ESTRATEGIA IS NULL OR (1 = 1${condicao}))` : ''}`,
	{ id: Number(id) || 0 }, transaction);
	return op || null;
}

async function linhas(id, transaction) {
	return consultar(`SELECT oc.ID_REGISTRO registro, oc.LIG_ID_CONCORRENTE concorrente, TRIM(c.DESCRICAO) descricao,
			TRIM(COALESCE(c.TEL_COMERCIAL, '')) telefone, TRIM(COALESCE(en.LOCALIDADE, '')) cidade, TRIM(COALESCE(en.UF, '')) uf,
			COALESCE(oc.VALOR_PROPOSTA, 0) valor_proposta, DATE_FORMAT(NULLIF(oc.DATA_CADASTRO, '0000-00-00'), '%Y-%m-%d') data_cadastro
		FROM ${PRI}.crm_oportunidade_concorrencia oc
		JOIN ${PRI}.crm_concorrente c ON c.ID_CONCORRENTE = oc.LIG_ID_CONCORRENTE
		LEFT JOIN ${PRI}.crm_concorrente_endereco en ON en.ID_REGISTRO = (SELECT MIN(x.ID_REGISTRO) FROM ${PRI}.crm_concorrente_endereco x WHERE x.LIG_ID_CONCORRENTE = c.ID_CONCORRENTE)
		WHERE oc.LIG_ID_OPORTUNIDADE = :id ORDER BY c.DESCRICAO, oc.ID_REGISTRO`, { id }, transaction);
}

/** Resposta da aba: a lista com a diferença de cada proposta para o total da oportunidade e a menor proposta. */
function resposta(op, lista) {
	const total = Number(op.total) || 0;
	const concorrentes = lista.map((l) => {
		const valor = Number(l.valor_proposta) || 0;
		return { ...l, valor_proposta: valor, diferenca: valor > 0 && total > 0 ? Math.round((valor - total) * 100) / 100 : null };
	});
	const propostas = concorrentes.map((c) => c.valor_proposta).filter((v) => v > 0);
	return { oportunidade: op.codigo, total_oportunidade: total, menor_proposta: propostas.length ? Math.min(...propostas) : null, concorrentes };
}

const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const textoLog = (lista) => lista.map((l) => `${l.descricao}${Number(l.valor_proposta) > 0 ? ` (R$ ${moeda(l.valor_proposta)})` : ''}`).join('; ');

/**
 * Confere a lista { concorrente, valor_proposta } enviada (concorrente repetido, valor e se o concorrente existe).
 * Devolve { lista: [{ concorrente, valor }], problemas }.
 */
async function validar(pedidos) {
	const problemas = [];
	if (!Array.isArray(pedidos)) problemas.push('Informe a lista de concorrentes.');
	const lista = [];
	const vistos = new Set();
	for (const [i, p] of (Array.isArray(pedidos) ? pedidos : []).entries()) {
		const linha = `Linha ${i + 1}`;
		const concorrente = Number(p && p.concorrente) || 0;
		const valor = p && p.valor_proposta !== undefined && p.valor_proposta !== null && p.valor_proposta !== '' ? Number(p.valor_proposta) : 0;
		if (!concorrente) { problemas.push(`${linha}: escolha o concorrente.`); continue; }
		if (vistos.has(concorrente)) problemas.push(`${linha}: o concorrente ${concorrente} já está na lista.`);
		vistos.add(concorrente);
		if (!Number.isFinite(valor) || valor < 0) problemas.push(`${linha}: o valor da proposta não pode ser negativo.`);
		else if (valor > VALOR_MAXIMO) problemas.push(`${linha}: o valor da proposta deve ser de até R$ ${moeda(VALOR_MAXIMO)}.`);
		lista.push({ concorrente, valor: Math.round(valor * 100) / 100 });
	}
	if (lista.length) {
		const existentes = await consultar(`SELECT ID_CONCORRENTE id FROM ${PRI}.crm_concorrente WHERE ID_CONCORRENTE IN (${[...vistos].join(',')})`);
		const ids = new Set(existentes.map((e) => Number(e.id)));
		for (const c of vistos) if (!ids.has(c)) problemas.push(`O concorrente ${c} não existe.`);
	}
	return { lista, problemas };
}

/** Grava a lista na oportunidade: altera o valor das linhas que ficam, inclui as novas e retira as que saíram. */
async function sincronizar(opId, lista, transaction) {
	const atuais = await consultar(`SELECT ID_REGISTRO id, LIG_ID_CONCORRENTE concorrente, COALESCE(VALOR_PROPOSTA, 0) valor
		FROM ${PRI}.crm_oportunidade_concorrencia WHERE LIG_ID_OPORTUNIDADE = :op ORDER BY ID_REGISTRO FOR UPDATE`, { op: opId }, transaction);
	const porConcorrente = new Map();
	const sobram = [];
	for (const a of atuais) {
		if (porConcorrente.has(Number(a.concorrente))) sobram.push(a.id); // repetido gravado antes: fica só a primeira linha
		else porConcorrente.set(Number(a.concorrente), a);
	}
	for (const item of lista) {
		const atual = porConcorrente.get(item.concorrente);
		if (atual) {
			porConcorrente.delete(item.concorrente);
			if (Number(atual.valor) !== item.valor) {
				await executar(`UPDATE ${PRI}.crm_oportunidade_concorrencia SET VALOR_PROPOSTA = :valor WHERE ID_REGISTRO = :id`, { valor: item.valor, id: atual.id }, transaction);
			}
		} else {
			await executar(`INSERT INTO ${PRI}.crm_oportunidade_concorrencia (LIG_ID_OPORTUNIDADE, LIG_ID_CONCORRENTE, VALOR_PROPOSTA, DATA_CADASTRO)
				VALUES (:op, :concorrente, :valor, CURDATE())`, { op: opId, concorrente: item.concorrente, valor: item.valor }, transaction);
		}
	}
	const retirar = [...sobram, ...[...porConcorrente.values()].map((a) => a.id)];
	if (retirar.length) await executar(`DELETE FROM ${PRI}.crm_oportunidade_concorrencia WHERE ID_REGISTRO IN (${retirar.map(Number).join(',')})`, {}, transaction);
}

/** GET /crm_oportunidade/:id/concorrentes */
async function listar(req, res) {
	try {
		const op = await oportunidade(req, helper.verificarDecodificarPk(req.params.id));
		if (!op) return res.status(404).json({ message: 'Oportunidade não encontrada.' });
		res.json(resposta(op, await linhas(op.codigo)));
	} catch (erro) {
		console.error('Erro ao ler os concorrentes da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao carregar os concorrentes da oportunidade.' });
	}
}

/**
 * PUT /crm_oportunidade/:id/concorrentes — { concorrentes: [{ concorrente, valor_proposta }] }: a lista inteira
 * (concorrente que sai da lista sai da oportunidade).
 */
async function gravar(req, res) {
	if (!(await helper.verificarPermissao('190.03', req.userId))) {
		return res.status(403).json({
			message: `Você não tem permissão para alterar oportunidades.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}190 - CRM Lista de Oportunidades &gt; Marcar Alterar Registro (190.03)</small>`,
		});
	}
	try {
		const op = await oportunidade(req, helper.verificarDecodificarPk(req.params.id));
		if (!op) return res.status(404).json({ message: 'Oportunidade não encontrada.' });

		const bloqueio = await regras.alteracaoBloqueada(op.codigo);
		if (bloqueio) return res.status(409).json({ message: bloqueio });

		const { lista, problemas } = await validar((req.body || {}).concorrentes);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });

		const antes = await linhas(op.codigo);
		await principal.transaction((transaction) => sincronizar(op.codigo, lista, transaction));
		const depois = await linhas(op.codigo);
		if (textoLog(antes) !== textoLog(depois)) {
			await auditoria.registrar(req, {
				tabela: 'crm_oportunidade', entidade: 'Oportunidade', rotulos: { concorrentes: 'Concorrentes' }, registroId: op.codigo, acao: 'A',
				antes: { concorrentes: textoLog(antes) }, depois: { concorrentes: textoLog(depois) }, descricao: op.descricao,
			});
		}
		res.json(resposta(op, depois));
	} catch (erro) {
		console.error('Erro ao gravar os concorrentes da oportunidade:', erro);
		res.status(500).json({ message: 'Erro ao gravar os concorrentes da oportunidade.' });
	}
}

module.exports = { listar, gravar, oportunidade, validar, sincronizar, linhas, textoLog };
