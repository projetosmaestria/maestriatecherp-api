const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const inventarioCusto = require('../../services/contabil/inventario_custo');
const posicaoInventario = require('../../services/contabil/posicao_inventario');

/*
 * Consultas do menu de contexto de Cadastros > Produtos do SAX desktop (_Shared/Produtos.pas) e os volumes do produto:
 *
 *   GET /produto/:id/compondo_lotes        "Compondo outros produtos em lotes de montagem" (LoteMontSubProd.pas): lotes abertos,
 *                                          sem pedido, em que o produto é componente, com o que falta montar
 *   GET /produto/:id/compondo_pedidos      "Compondo outros produtos em pedidos de venda" (PedVendaSubProd.pas): pedidos a
 *                                          faturar em que o produto é componente, com a quantidade proporcional ao pendente
 *   GET /produto/:id/estoque_inventariado  009.14 "Estoque inventariado" (EstoqueEmpresa.pas): saldo fiscal, custo médio
 *                                          fiscal e total por empresa liberada; sem a 009.11 o custo não vai
 *   GET /produto/:id/volumes               volumes do produto (u_cadastroVolumesProdutos.pas, produtos_volumes)
 *   PUT /produto/:id/volumes  009.03       { volumes: [{ id?, altura, largura, profundidade, peso, empilhamento }] }
 *
 * Volumes: o desktop apaga e regrava todos, e os endereços do armazém (amz_endereco_produto.ID_VOLUME) ficam apontando
 * para volumes que não existem mais. Aqui o volume alterado mantém o ID e o que tem endereço no armazém não pode sair.
 */

const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => publico.query(sql, { replacements, transaction });
const n = (v) => Number(v) || 0;
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

const CAD = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const PERM = {
	consultar: { codigo: '009.01', nome: 'Consultar - Acesso pelo Menu', acao: 'consultar o cadastro de produtos' },
	alterar: { codigo: '009.03', nome: 'Alterar', acao: 'alterar os volumes do produto' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', acao: 'ver os custos do produto' },
	inventariado: { codigo: '009.14', nome: 'Estoque Inventariado', acao: 'ver o estoque inventariado do produto' },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAD} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, p) => (req.supervisor === 'S' ? true : helper.verificarPermissao(p.codigo, req.userId));

async function produtoDaRota(req, res, permissao) {
	if (!(await pode(req, permissao))) { res.status(403).json({ message: aviso(permissao) }); return null; }
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [p] = codigo ? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO = :codigo', { codigo }) : [];
	if (!p) { res.status(404).json({ message: 'Produto não encontrado.' }); return null; }
	return p;
}

const paginacao = (q) => ({ limit: Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500), offset: Math.max(parseInt(q.offset, 10) || 0, 0) });
const UNIDADE_BASE = `(SELECT TRIM(u.SIGLA) FROM unid_prod u WHERE u.PRODUTO = :produto AND ABS(u.FATOR_QTDE - 1) < 0.000001 AND ABS(u.FATOR_VAL - 1) < 0.000001 ORDER BY u.ITEM LIMIT 1)`;

/** Lista paginada com o total de registros e a soma da quantidade. */
async function listar(res, req, p, { campos, de, ordem, repl = {} }) {
	const r = { produto: p.codigo, ...repl };
	const [[t], data] = await Promise.all([
		consultar(`SELECT COUNT(*) total, COALESCE(SUM(x.quantidade), 0) quantidade, ${UNIDADE_BASE} unidade FROM (SELECT ${campos} ${de}) x`, r),
		consultar(`SELECT ${campos} ${de} ORDER BY ${ordem} LIMIT :limit OFFSET :offset`, { ...r, ...paginacao(req.query) }),
	]);
	res.json({ total: n(t.total), quantidade: n(t.quantidade), unidade: t.unidade || '', data: data.map((l) => ({ ...l, quantidade: n(l.quantidade) })) });
}

/** GET /produto/:id/compondo_lotes */
module.exports.compondoLotes = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		await listar(res, req, p, {
			campos: `l.CODIGO lote, DATE_FORMAT(l.DATA_ABERTURA, '%Y-%m-%d') data, TIME_FORMAT(l.HORA_ABERTURA, '%H:%i') hora, cl.ITEM item,
				pl.PRODUTO acabado, TRIM(pa.DESCRICAO) acabado_descricao, TRIM(st.NOME) setor, (cl.QUANTIDADE - COALESCE(cl.QTDE_MONTADA, 0)) quantidade`,
			de: `FROM ${PRI()}.comp_lote cl
				JOIN ${PRI()}.pro_lote pl ON pl.LOTE = cl.LOTE AND pl.ITEM = cl.ITEM
				JOIN ${PRI()}.cad_lote l ON l.CODIGO = cl.LOTE
				LEFT JOIN cad_prod pa ON pa.CODIGO = pl.PRODUTO
				LEFT JOIN ${PRI()}.setores st ON st.CODIGO = l.ORIGEM
				WHERE cl.SUBPRODUTO = :produto AND l.SITUACAO = 'A' AND pl.PEDIDO <= 0${await filiais.condicao(req, 'st.FILIAL')}`,
			ordem: 'l.DATA_ABERTURA, l.HORA_ABERTURA, l.CODIGO, cl.ITEM',
		});
	} catch (erro) {
		console.error('Produto compondo lotes de montagem:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar os lotes de montagem do componente.' });
	}
};

/** GET /produto/:id/compondo_pedidos */
module.exports.compondoPedidos = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		// Pendente do item: o separado, quando maior que o não movimentado (como o desktop), na unidade base
		const pendente = 'GREATEST(po.QTDE_SEPARADA, po.QUANTIDADE - po.QTDE_MOV)';
		await listar(res, req, p, {
			campos: `co.CODIGO pedido, DATE_FORMAT(co.DATA_PEDIDO, '%Y-%m-%d') data, IF(co.PREVISAO_ENTREGA > '1900-01-01', DATE_FORMAT(co.PREVISAO_ENTREGA, '%Y-%m-%d'), NULL) previsao,
				co.CLIENTE cliente_codigo, TRIM(c.NOME) cliente, po.SEQUENCIA sequencia, po.PRODUTO acabado, TRIM(pa.DESCRICAO) acabado_descricao,
				COALESCE(cl.QUANTIDADE / NULLIF(po.QUANTIDADE, 0) * ${pendente}, 0) quantidade`,
			de: `FROM ${PRI()}.comp_orca cl
				JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = cl.ORCAMENTO AND po.SEQUENCIA = cl.SEQUENCIA
				JOIN ${PRI()}.cad_orca co ON co.CODIGO = po.ORCAMENTO
				LEFT JOIN cad_clie c ON c.CODIGO = co.CLIENTE
				LEFT JOIN cad_prod pa ON pa.CODIGO = po.PRODUTO
				WHERE cl.SUBPRODUTO = :produto AND co.SITUACAO IN ('AI', 'AP', 'FP') AND po.APROVADO IN ('A', 'G', 'C', 'P')${await filiais.condicao(req, 'co.FILIAL')}`,
			ordem: 'co.PREVISAO_ENTREGA, co.CODIGO, po.SEQUENCIA',
		});
	} catch (erro) {
		console.error('Produto compondo pedidos de venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar os pedidos de venda do componente.' });
	}
};

/** Um ano antes da data (início do custo quando a empresa não tem inventário, como o desktop). */
function umAnoAntes(data) {
	const [a, m, d] = data.split('-').map(Number);
	return `${a - 1}-${String(m).padStart(2, '0')}-${String(m === 2 && d === 29 ? 28 : d).padStart(2, '0')}`;
}

/** Dia seguinte (YYYY-MM-DD). */
const diaSeguinte = (data) => new Date(Date.parse(`${data}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** GET /produto/:id/estoque_inventariado */
module.exports.estoqueInventariado = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.inventariado);
		if (!p) return;
		const verCustos = !!(await pode(req, PERM.custos));
		const dia = hoje();
		const empresas = await consultar(`SELECT e.FILIAL filial, TRIM(COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL)) nome
			FROM ${PRI()}.empresas e WHERE 1 = 1${await filiais.condicao(req, 'e.FILIAL')} ORDER BY e.FILIAL`);
		const linhas = [];
		for (const e of empresas) {
			const filial = Number(e.filial);
			const posicao = await posicaoInventario.consultarPosicao(req, { filial, data: dia, produto: p.codigo, unidade: 'todas', zerados: 'S', limit: '0' });
			// Saldo na unidade base (fator 1); sem ela, o da primeira unidade multiplicado pelo fator
			const base = posicao.data.find((u) => Math.abs(u.fator_qtde - 1) < 1e-7) || posicao.data[0];
			const saldo = base ? base.saldo * (base.fator_qtde || 1) : 0;
			let custo = null;
			if (verCustos) {
				const inv = posicao.inventario;
				const r = await inventarioCusto.custosDosProdutos({
					filial, inicio: inv ? diaSeguinte(inv.data_final) : umAnoAntes(dia), fim: dia, tipoCusto: 'M', multiplicador: 1,
					anterior: inv ? inv.codigo : 0, produtos: [p.codigo], gravar: false,
				});
				custo = n(r.custos.get(p.codigo));
			}
			linhas.push({
				filial, nome: e.nome, casas: posicao.casas, saldo, unidade: base ? base.unidade : '', custo,
				total: custo === null ? null : Math.round(saldo * custo * 100) / 100, inventario: posicao.inventario, periodo_texto: posicao.periodo_texto,
			});
		}
		res.json({ produto: p, data: dia, ver_custos: verCustos, aviso_custos: verCustos ? '' : aviso(PERM.custos), linhas });
	} catch (erro) {
		console.error('Estoque inventariado do produto:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar o estoque inventariado do produto.' });
	}
};

// ---------- Volumes ----------

const MAX_VOLUMES = 200;
const MEDIDAS = { altura: 'a altura', largura: 'a largura', profundidade: 'a profundidade', peso: 'o peso' };

const lerVolumes = (codigo, t) => consultar(`SELECT ID id, SEQ seq, TRIM(DESCRICAO) descricao, ALTURA altura, LARGURA largura, PROFUNDIDADE profundidade, PESO peso, EMPILHAMENTO_MAXIMO empilhamento
	FROM ${PRI()}.produtos_volumes WHERE ID_PRODUTO = :codigo ORDER BY SEQ, ID${t ? ' FOR UPDATE' : ''}`, { codigo }, t)
	.then((l) => l.map((v) => ({ id: Number(v.id), seq: Number(v.seq), descricao: v.descricao, altura: n(v.altura), largura: n(v.largura), profundidade: n(v.profundidade), peso: n(v.peso), empilhamento: n(v.empilhamento) })));
const textoVolumes = (lista) => lista.map((v, i) => `VOL.${i + 1}: ${v.altura} x ${v.largura} x ${v.profundidade} cm, ${v.peso} kg${v.empilhamento ? `, empilha ${v.empilhamento}` : ''}`).join('; ');

/** Validação sem banco: { volumes, problemas }. */
function validarVolumes(corpo) {
	const lista = Array.isArray(corpo && corpo.volumes) ? corpo.volumes : null;
	if (!lista) return { volumes: [], problemas: ['Informe a lista de volumes.'] };
	if (lista.length > MAX_VOLUMES) return { volumes: [], problemas: [`Informe no máximo ${MAX_VOLUMES} volumes.`] };
	const problemas = [];
	const usados = new Set();
	const volumes = lista.map((item, i) => {
		const v = { id: parseInt(item && item.id, 10) || 0, empilhamento: Number((item && item.empilhamento) || 0) };
		for (const [campo, nome] of Object.entries(MEDIDAS)) {
			v[campo] = Math.round(Number(item && item[campo]) * 100) / 100;
			if (!(v[campo] > 0) || v[campo] > 9999999) problemas.push(`Volume ${i + 1}: informe ${nome}.`);
		}
		if (!Number.isInteger(v.empilhamento) || v.empilhamento < 0 || v.empilhamento > 999999) problemas.push(`Volume ${i + 1}: o empilhamento máximo deve ser um número inteiro.`);
		if (v.id && usados.has(v.id)) problemas.push(`Volume ${i + 1}: está repetido na lista.`);
		usados.add(v.id);
		return v;
	});
	return { volumes, problemas };
}

const semTabela = (erro) => !!(erro && erro.parent && erro.parent.errno === 1146);

/** GET /produto/:id/volumes */
module.exports.volumes = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.consultar);
		if (!p) return;
		const podeAlterar = !!(await pode(req, PERM.alterar));
		res.json({ produto: p, volumes: await lerVolumes(p.codigo), pode_alterar: podeAlterar, aviso: podeAlterar ? '' : aviso(PERM.alterar) });
	} catch (erro) {
		if (semTabela(erro)) return res.status(409).json({ message: 'Esta base ainda não tem os volumes de produto (tabela produtos_volumes). Atualize o MaestriaTech desktop.' });
		console.error('Volumes do produto:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar os volumes do produto.' });
	}
};

/** PUT /produto/:id/volumes — grava a lista inteira e a quantidade de volumes do cadastro (cad_prod.VOLUMES). */
module.exports.gravarVolumes = async function (req, res) {
	try {
		const p = await produtoDaRota(req, res, PERM.alterar);
		if (!p) return;
		const { volumes, problemas } = validarVolumes(req.body);
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), problemas });
		const r = await publico.transaction(async (t) => {
			const antes = await lerVolumes(p.codigo, t);
			const existentes = new Set(antes.map((v) => v.id));
			if (volumes.some((v) => v.id && !existentes.has(v.id))) return { conflito: 'Os volumes mudaram desde que a janela foi aberta. Abra de novo e refaça a alteração.' };
			const ficam = new Set(volumes.map((v) => v.id));
			const saem = antes.filter((v) => !ficam.has(v.id));
			if (saem.length) {
				const ids = saem.map((v) => v.id);
				const presos = await consultar(`SELECT DISTINCT ID_VOLUME id FROM ${PRI()}.amz_endereco_produto WHERE ID_PRODUTO = :codigo AND ID_VOLUME IN (:ids)`, { codigo: p.codigo, ids }, t)
					.catch((e) => { if (semTabela(e)) return []; throw e; });
				if (presos.length) {
					const nomes = saem.filter((v) => presos.some((x) => Number(x.id) === v.id)).map((v) => v.descricao);
					return { conflito: `Nada foi gravado: ${nomes.join(', ')} ${nomes.length > 1 ? 'têm' : 'tem'} endereço no armazém. Retire do endereço antes de excluir o volume.` };
				}
				await executar(`DELETE FROM ${PRI()}.produtos_volumes WHERE ID_PRODUTO = :codigo AND ID IN (:ids)`, { codigo: p.codigo, ids }, t);
			}
			for (const [i, v] of volumes.entries()) {
				const dados = { ...v, codigo: p.codigo, seq: i + 1, descricao: `VOL.${i + 1}` };
				if (v.id) {
					await executar(`UPDATE ${PRI()}.produtos_volumes SET SEQ = :seq, DESCRICAO = :descricao, ALTURA = :altura, LARGURA = :largura, PROFUNDIDADE = :profundidade, PESO = :peso, EMPILHAMENTO_MAXIMO = :empilhamento
						WHERE ID = :id AND ID_PRODUTO = :codigo`, dados, t);
				} else {
					await executar(`INSERT INTO ${PRI()}.produtos_volumes (ID_PRODUTO, SEQ, DESCRICAO, ALTURA, LARGURA, PROFUNDIDADE, PESO, EMPILHAMENTO_MAXIMO, DATA_CADASTRO)
						VALUES (:codigo, :seq, :descricao, :altura, :largura, :profundidade, :peso, :empilhamento, CURRENT_DATE())`, dados, t);
				}
			}
			await executar('UPDATE cad_prod SET VOLUMES = :total WHERE CODIGO = :codigo', { total: volumes.length, codigo: p.codigo }, t);
			return { antes };
		});
		if (r.conflito) return res.status(409).json({ message: r.conflito });
		await auditoria.registrar(req, {
			tabela: 'cad_prod', entidade: 'Produto', registroId: p.codigo, acao: 'A', antes: { volumes: textoVolumes(r.antes) }, depois: { volumes: textoVolumes(volumes) }, rotulos: { volumes: 'Volumes' }, descricao: p.descricao,
		}).catch((e) => console.error('[produto_consultas] auditoria:', e.message));
		res.json({ message: 'Volumes gravados.', volumes: await lerVolumes(p.codigo) });
	} catch (erro) {
		if (semTabela(erro)) return res.status(409).json({ message: 'Esta base ainda não tem os volumes de produto (tabela produtos_volumes). Atualize o MaestriaTech desktop.' });
		console.error('Gravar volumes do produto:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao gravar os volumes. Nada foi gravado.' });
	}
};

module.exports._interno = { validarVolumes, umAnoAntes, diaSeguinte };
