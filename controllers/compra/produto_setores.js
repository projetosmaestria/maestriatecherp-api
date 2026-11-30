const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Seção "Setores: local e estoque mínimo" do cadastro de produtos — itens do menu de contexto da consulta de produtos
 * do SAX desktop que viraram parte do cadastro (decisão de 28/11/2026):
 *   - "Local do Produto" (Produtos.pas LocaldoProdutoClick → _Shared/CadLocalProduto.pas): local do produto em cada
 *     setor ativo (prod_setor.LOCAL_PRODUTO) e o histórico de cada troca (prod_setor_historico), permissão 009.42;
 *   - "Estoque mínimo" (ppEstoqueminimoClick → _Shared/uFrmProdutoEstoqueMinimoSetor.pas): prod_setor.ESTOQUE_MINIMO
 *     por setor (o desktop não confere permissão; o SAX Web exige a 009.03 Alterar do cadastro).
 * Só os setores das empresas liberadas ao usuário (Colaboradores > Liberação de filial). Grava na hora, sem o Salvar.
 *
 *   GET /produto/:id/setores                     009.01  setores ativos com local, estoque mínimo e saldo
 *   GET /produto/:id/setores/:setor/historico    009.42  trocas de local do setor (mais recentes primeiro)
 *   PUT /produto/:id/setores                     009.42 (local) / 009.03 (mínimo)  { setores: [{ setor, local?, estoque_minimo? }] }
 *
 * Como o desktop: a troca de local grava uma linha no histórico (quem, quando, local anterior e atual); setor sem linha
 * em prod_setor ganha a linha com a unidade padrão de entrada (ID_UNID_PROD/FATOR_QTDE) e estoque zero. Diferente do
 * desktop, a linha que já existe não tem a unidade trocada (o desktop regravava ID_UNID_PROD/FATOR_QTDE de todos os
 * setores com a unidade padrão de entrada a cada gravação, o que pode mudar a leitura do saldo já gravado).
 */

const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });

const CAD = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PERM = {
	consultar: { codigo: '009.01', nome: 'Consultar - Acesso pelo Menu', acao: 'consultar os setores do produto' },
	local: { codigo: '009.42', nome: 'Altera Local do Produto', acao: 'alterar o local do produto nos setores' },
	historico: { codigo: '009.42', nome: 'Altera Local do Produto', acao: 'consultar o histórico de locais do produto' },
	minimo: { codigo: '009.03', nome: 'Alterar', acao: 'alterar o estoque mínimo do produto por setor' },
};
const TAMANHO_LOCAL = 200; // prod_setor.LOCAL_PRODUTO varchar(200)
const MINIMO_MAXIMO = 999999999999; // decimal(19,7)

const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAD} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const semPermissao = (res, p) => res.status(403).json({ message: aviso(p) });
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);

// Data e hora do Brasil (o MySQL pode estar em UTC)
function agora() {
	const d = new Date();
	return {
		data: d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }),
		hora: d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour12: false }),
	};
}
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const texto = (v) => String(v ?? '').trim();
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};

async function produtoDaRota(req, res, permissao) {
	if (!(await pode(req, permissao))) { semPermissao(res, permissao); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [p] = codigo ? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo }) : [];
	if (!p) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	return p;
}

/** Setores ativos das empresas liberadas, com a linha do produto em prod_setor (sem a das referências de grade). */
async function setoresDoProduto(req, codigo, transaction) {
	return consultar(`
		SELECT s.CODIGO setor, TRIM(s.NOME) nome, s.FILIAL filial,
		       (SELECT COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM ${PRI()}.empresas e WHERE e.FILIAL = s.FILIAL LIMIT 1) empresa,
		       ps.CODIGO linha, TRIM(ps.LOCAL_PRODUTO) local, COALESCE(ps.ESTOQUE_MINIMO, 0) estoque_minimo, COALESCE(ps.ESTOQUE, 0) estoque
		  FROM ${PRI()}.setores s
		  LEFT JOIN ${PRI()}.prod_setor ps ON ps.SETOR = s.CODIGO AND ps.PRODUTO = :codigo AND IFNULL(ps.LIG_COD_REFERENCIA, 0) = 0
		 WHERE s.ATIVO = 'S'${await filiais.condicao(req, 's.FILIAL')}
		 ORDER BY s.FILIAL, s.CODIGO`, { codigo }, transaction);
}

/** GET /produto/:id/setores */
module.exports.listar = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		const [linhas, podeLocal, podeMinimo] = await Promise.all([setoresDoProduto(req, p.codigo), pode(req, PERM.local), pode(req, PERM.minimo)]);
		res.json({
			produto: p.codigo,
			setores: linhas.map((l) => ({
				setor: Number(l.setor), nome: l.nome || `Setor ${l.setor}`, filial: Number(l.filial) || 0, empresa: l.empresa || '',
				local: l.local || '', estoque_minimo: Number(l.estoque_minimo) || 0, estoque: Number(l.estoque) || 0, cadastrado: !!l.linha,
			})),
			permissoes: { local: !!podeLocal, minimo: !!podeMinimo },
			avisos: { local: podeLocal ? '' : aviso(PERM.local), minimo: podeMinimo ? '' : aviso(PERM.minimo) },
		});
	} catch (erro) {
		console.error('Setores do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar os setores do produto.' });
	}
};

/** GET /produto/:id/setores/:setor/historico */
module.exports.historico = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.historico);
		if (!p) return;
		const setor = Number(req.params.setor) || 0;
		const [s] = await consultar(`SELECT CODIGO, FILIAL FROM ${PRI()}.setores WHERE CODIGO = :setor`, { setor });
		if (!s || !(await filiais.liberada(req, s.FILIAL))) return res.status(404).json({ message: 'Setor não encontrado.' });
		const linhas = await consultar(`
			SELECT h.ID id, h.DATA_ALTERACAO data, TIME_FORMAT(h.HORA_ALTERACAO, '%H:%i') hora, TRIM(h.LOCAL_ANTERIOR) anterior, TRIM(h.LOCAL_ATUAL) atual,
			       h.VENDEDOR_ID usuario_id, (SELECT COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) FROM cad_vend v WHERE v.CODIGO = h.VENDEDOR_ID) usuario
			  FROM ${PRI()}.prod_setor_historico h
			 WHERE h.PRODUTO_ID = :codigo AND h.SETOR_ID = :setor
			 ORDER BY h.ID DESC LIMIT 200`, { codigo: p.codigo, setor });
		res.json({ setor, data: linhas.map((l) => ({ ...l, data: dataIso(l.data), usuario: l.usuario || (Number(l.usuario_id) ? `Usuário ${l.usuario_id}` : '') })) });
	} catch (erro) {
		console.error('Histórico de locais do produto:', erro);
		res.status(500).json({ message: 'Erro ao consultar o histórico de locais do produto.' });
	}
};

/** Validação do corpo do PUT: devolve { alteracoes, problemas } (sem banco). */
function validar(corpo, atuais) {
	const problemas = [];
	const alteracoes = [];
	const lista = Array.isArray(corpo && corpo.setores) ? corpo.setores : null;
	if (!lista) return { alteracoes, problemas: ['Informe a lista de setores.'] };
	const porSetor = new Map(atuais.map((a) => [Number(a.setor), a]));
	const vistos = new Set();
	for (const item of lista) {
		const setor = Number(item && item.setor) || 0;
		const atual = porSetor.get(setor);
		if (!atual) { problemas.push(`Setor ${setor || '(vazio)'} não está ativo ou não pertence a uma empresa liberada para você.`); continue; }
		if (vistos.has(setor)) { problemas.push(`Setor ${setor} repetido na lista.`); continue; }
		vistos.add(setor);
		const mudanca = { setor, nome: atual.nome || `Setor ${setor}`, atual };
		if (item.local !== undefined) {
			const local = texto(item.local);
			if (local.length > TAMANHO_LOCAL) problemas.push(`${mudanca.nome}: o local tem no máximo ${TAMANHO_LOCAL} caracteres.`);
			else if (local !== texto(atual.local)) mudanca.local = local;
		}
		if (item.estoque_minimo !== undefined) {
			const minimo = numero(item.estoque_minimo);
			if (Number.isNaN(minimo) || minimo < 0 || minimo > MINIMO_MAXIMO) problemas.push(`${mudanca.nome}: estoque mínimo inválido.`);
			else if (Math.round(minimo * 1e7) !== Math.round((Number(atual.estoque_minimo) || 0) * 1e7)) mudanca.estoque_minimo = minimo;
		}
		if (mudanca.local !== undefined || mudanca.estoque_minimo !== undefined) alteracoes.push(mudanca);
	}
	return { alteracoes, problemas };
}

/** PUT /produto/:id/setores */
module.exports.gravar = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		const atuais = await setoresDoProduto(req, p.codigo);
		const { alteracoes, problemas } = validar(req.body, atuais);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), problemas });
		if (!alteracoes.length) return res.json({ message: 'Nada foi alterado.', alterados: 0 });
		if (alteracoes.some((a) => a.local !== undefined) && !(await pode(req, PERM.local))) return semPermissao(res, PERM.local);
		if (alteracoes.some((a) => a.estoque_minimo !== undefined) && !(await pode(req, PERM.minimo))) return semPermissao(res, PERM.minimo);

		const { data, hora } = agora();
		const usuario = Number(req.userId) || 0;
		await publico.transaction(async (t) => {
			const [unidade] = await consultar("SELECT CODIGO codigo, FATOR_QTDE fator FROM unid_prod WHERE PRODUTO = :codigo AND PADR_ENT = 'S' ORDER BY CODIGO LIMIT 1", { codigo: p.codigo }, t);
			for (const a of alteracoes) {
				const sets = [];
				const r = { codigo: p.codigo, setor: a.setor };
				if (a.local !== undefined) { sets.push('LOCAL_PRODUTO = :local'); r.local = a.local; }
				if (a.estoque_minimo !== undefined) { sets.push('ESTOQUE_MINIMO = :minimo'); r.minimo = a.estoque_minimo; }
				const [, info] = await executar(`UPDATE ${PRI()}.prod_setor SET ${sets.join(', ')} WHERE PRODUTO = :codigo AND SETOR = :setor AND IFNULL(LIG_COD_REFERENCIA, 0) = 0`, r, t);
				const afetadas = info && (info.affectedRows !== undefined ? info.affectedRows : info.rowCount);
				if (!a.atual.linha && !afetadas) {
					await executar(`INSERT INTO ${PRI()}.prod_setor (SETOR, PRODUTO, ESTOQUE, LOCAL_PRODUTO, ID_UNID_PROD, FATOR_QTDE, ESTOQUE_MINIMO)
						VALUES (:setor, :codigo, 0, :local, :unidade, :fator, :minimo)`, {
						setor: a.setor, codigo: p.codigo, local: a.local !== undefined ? a.local : '', minimo: a.estoque_minimo !== undefined ? a.estoque_minimo : 0,
						unidade: unidade ? unidade.codigo : null, fator: unidade && Number(unidade.fator) > 0 ? Number(unidade.fator) : 1,
					}, t);
				}
				if (a.local !== undefined) {
					await executar(`INSERT INTO ${PRI()}.prod_setor_historico (SETOR_ID, PRODUTO_ID, VENDEDOR_ID, LOCAL_ANTERIOR, LOCAL_ATUAL, DATA_ALTERACAO, HORA_ALTERACAO)
						VALUES (:setor, :codigo, :usuario, :anterior, :atual, :data, :hora)`, { setor: a.setor, codigo: p.codigo, usuario, anterior: texto(a.atual.local), atual: a.local, data, hora }, t);
				}
			}
		});

		// Log no próprio produto (Histórico de alterações do cadastro)
		const antes = {};
		const depois = {};
		const rotulos = {};
		for (const a of alteracoes) {
			if (a.local !== undefined) {
				const k = `local_setor_${a.setor}`;
				antes[k] = texto(a.atual.local); depois[k] = a.local; rotulos[k] = `Local no setor ${a.nome}`;
			}
			if (a.estoque_minimo !== undefined) {
				const k = `minimo_setor_${a.setor}`;
				antes[k] = String(Number(a.atual.estoque_minimo) || 0).replace('.', ','); depois[k] = String(a.estoque_minimo).replace('.', ','); rotulos[k] = `Estoque mínimo no setor ${a.nome}`;
			}
		}
		await auditoria.registrar(req, { tabela: 'cad_prod', entidade: 'Produto', registroId: p.codigo, acao: 'A', antes, depois, rotulos, descricao: p.descricao })
			.catch((e) => console.error('[produto_setores] auditoria:', e.message));
		res.json({ message: `${alteracoes.length} setor(es) atualizado(s).`, alterados: alteracoes.length });
	} catch (erro) {
		console.error('Gravar setores do produto:', erro);
		res.status(500).json({ message: 'Não foi possível gravar os setores do produto agora.' });
	}
};

module.exports.interno = { validar, PERM, TAMANHO_LOCAL };
