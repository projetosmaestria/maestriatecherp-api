const b = require('./banco');
const vencimentos = require('../../../utils/vencimento');

/*
 * Conta a pagar do frete gerada ao faturar o pedido com previsão de viagem (chamado 51693, etapa 3, decisões de
 * 19/12/2026). Só no SAX Web: o faturamento do desktop não gera.
 *   - Liga com o parâmetro da empresa "Plano financeiro da conta a pagar do frete" (empresa_parametros.frete_pagar_plano);
 *     vazio ou zero, nada muda.
 *   - Cada nota é 1 viagem do tipo do veículo da placa, com o valor da viagem desse tipo gravado na previsão
 *     (previsao_viagem_orcamento.VALOR_UNITARIO). CIF e FOB geram; "Outro" (frete com CT-e) não.
 *   - Fornecedor: o proprietário do veículo (cad_veic.VEICULO_PROPRIETARIO_ID); sem ele, a transportadora do veículo;
 *     sem ela, a transportadora do pedido. Veículo próprio (proprietário com a raiz do CNPJ da empresa) não gera.
 *   - Vencimento: emissão + "Dias para o vencimento da conta a pagar do frete" (padrão 30). Plano do parâmetro e
 *     centro de custo do pedido.
 *   - Sem placa, veículo sem tipo, tipo fora da previsão (sem valor) ou sem fornecedor: não gera e avisa.
 *   - Quem tem a 1054.01 troca fornecedor, valor e vencimento, ou não gera naquela nota; sem ela, 403.
 *   - Gravado na mesma transação da nota (ct_pagar.CHAVE_MVTO = nota: a exclusão da nota apaga o título junto);
 *     o teto de gastos não é conferido (decisão 9).
 */

const PERMISSAO_ALTERAR = {
	codigo: '1054.01', nome: 'Alterar a conta a pagar do frete no faturamento',
	caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 1054 - Conta a pagar do frete',
};
const DIAS_PADRAO = 30;

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const ascii = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '');
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(new Date(`${v}T12:00:00Z`).getTime()) ? String(v) : '');

function somarDias(data, dias) {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + (Number(dias) || 0));
	return d.toISOString().slice(0, 10);
}

/** Parâmetros da empresa: { plano, dias } ou null (desligado, ou base sem as colunas do script). */
async function parametros(filial, t = null) {
	const [p] = await b.consultar(`SELECT frete_pagar_plano AS plano, frete_pagar_dias_vencimento AS dias
		FROM ${b.PRI()}.empresa_parametros WHERE empresa_id = :f`, { f: num(filial) }, t).catch(() => []);
	if (!p || !(num(p.plano) > 0)) return null;
	const dias = p.dias === null || p.dias === undefined ? DIAS_PADRAO : Math.min(365, Math.max(0, num(p.dias)));
	return { plano: num(p.plano), dias };
}

async function fornecedor(codigo, t = null) {
	if (!(num(codigo) > 0)) return null;
	const [f] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(RAZAO_SOCIAL) AS razao, TRIM(NOME_FANTASIA) AS fantasia, CNPJ AS cnpj, ATIVO AS ativo
		FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, { c: num(codigo) }, t).catch(() => []);
	return f ? { codigo: num(f.codigo), nome: texto(f.fantasia) || texto(f.razao), razao_social: texto(f.razao), cnpj: texto(f.cnpj), ativo: f.ativo !== 'N' } : null;
}

async function plano(codigo, t = null) {
	const [p] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS descricao, ATIVO AS ativo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: num(codigo) }, t).catch(() => []);
	return p ? { codigo: num(p.codigo), descricao: texto(p.descricao), ativo: p.ativo !== 'N' } : null;
}

/**
 * Proposta da conta a pagar do frete para a nota, ou null quando o recurso não vale (parâmetro desligado, pedido sem
 * previsão ou só "Outro"). situacoes: as de previsaoFaturamento.situacao() de cada pedido da nota.
 * { gerar, motivo, proprio, pedidos, placa, tipo: { codigo, descricao }, fornecedor, origem, valor, vencimento, dias,
 *   plano: { codigo, descricao }, centro }
 */
async function proposta({ situacoes, filial, centro, transportadoraPedido, emissao, transaction: t = null }) {
	const validas = (situacoes || []).filter((s) => s && s.modalidade !== 'OUTRO');
	if (!validas.length) return null;
	const par = await parametros(filial, t);
	if (!par) return null;
	const pl = await plano(par.plano, t);
	const s0 = validas[0];
	const v = s0.veiculo || null;
	const r = {
		gerar: false, motivo: '', proprio: false, pedidos: validas.map((s) => s.pedido),
		placa: v ? v.placa : '', tipo: v && v.tipo ? { codigo: v.tipo, descricao: v.tipo_descricao || `Tipo ${v.tipo}` } : null,
		fornecedor: null, origem: '', valor: 0, vencimento: somarDias(emissao, par.dias), dias: par.dias,
		plano: pl ? { codigo: pl.codigo, descricao: pl.descricao } : { codigo: par.plano, descricao: '' }, centro: num(centro),
	};
	if (!v || !v.placa) { r.motivo = 'Conta a pagar do frete não gerada: o pedido não tem a placa do veículo.'; return r; }
	if (!v.tipo) { r.motivo = `Conta a pagar do frete não gerada: o veículo ${v.placa} não tem o tipo de veículo no cadastro.`; return r; }

	// Valor da viagem do tipo: do pedido que tem o tipo na previsão
	const viagem = validas.flatMap((s) => s.viagens || []).find((x) => num(x.tipo) === v.tipo);
	r.valor = viagem ? b.r2(viagem.valor_viagem) : 0;

	const [cv] = await b.consultar(`SELECT COALESCE(VEICULO_PROPRIETARIO_ID, 0) AS proprietario, COALESCE(TRANSPORTADORA, 0) AS transportadora
		FROM ${b.PUB()}.cad_veic WHERE CODIGO = :c`, { c: num(v.codigo) }, t).catch(() => []);
	const dono = await fornecedor(cv && cv.proprietario, t);
	if (dono) {
		const [emp] = await b.consultar(`SELECT CNPJ AS cnpj FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: num(filial) }, t).catch(() => []);
		const raiz = digitos(emp && emp.cnpj).slice(0, 8);
		if (raiz.length === 8 && digitos(dono.cnpj).length === 14 && digitos(dono.cnpj).slice(0, 8) === raiz) {
			r.proprio = true;
			r.fornecedor = { codigo: dono.codigo, nome: dono.nome };
			r.origem = 'proprietario';
			r.motivo = `Conta a pagar do frete não gerada: o veículo ${v.placa} é próprio (proprietário com o CNPJ da empresa).`;
			return r;
		}
	}
	const opcoes = [[dono, 'proprietario'], [await fornecedor(cv && cv.transportadora, t), 'transportadora_veiculo'], [await fornecedor(transportadoraPedido, t), 'transportadora_pedido']];
	const achado = opcoes.find(([f]) => f);
	if (achado) { r.fornecedor = { codigo: achado[0].codigo, nome: achado[0].nome }; r.origem = achado[1]; }

	if (!r.fornecedor) r.motivo = `Conta a pagar do frete não gerada: o veículo ${v.placa} não tem proprietário nem transportadora, e o pedido não tem transportadora.`;
	else if (!viagem) r.motivo = `Conta a pagar do frete não gerada: o tipo ${r.tipo.descricao} do veículo ${v.placa} não está na previsão de viagem, então não há valor da viagem.`;
	else if (!(r.valor > 0)) r.motivo = `Conta a pagar do frete não gerada: a viagem do tipo ${r.tipo.descricao} está sem valor na previsão.`;
	else r.gerar = true;
	return r;
}

/** Histórico do título: "Frete da NF x - pedido y - placa z (tipo)". */
function historico(p, numero) {
	return `Frete da NF ${numero} - pedido ${p.pedidos.join(', ')} - placa ${p.placa}${p.tipo ? ` (${p.tipo.descricao})` : ''}`;
}

/** O que o usuário mudou em relação à proposta (corpo.frete_pagar = { gerar, fornecedor, valor, vencimento }). */
function alteracoes(p, pedido) {
	if (!pedido || typeof pedido !== 'object') return null;
	const gerar = pedido.gerar === undefined ? p.gerar : !(pedido.gerar === false || pedido.gerar === 'N' || pedido.gerar === 0 || pedido.gerar === '0');
	const forn = pedido.fornecedor === undefined ? num(p.fornecedor && p.fornecedor.codigo) : num(pedido.fornecedor);
	const valor = pedido.valor === undefined ? p.valor : b.r2(pedido.valor);
	const venc = pedido.vencimento === undefined ? p.vencimento : String(pedido.vencimento || '');
	const mudou = gerar !== p.gerar || (gerar && (forn !== num(p.fornecedor && p.fornecedor.codigo) || valor !== p.valor || venc !== p.vencimento));
	return { gerar, fornecedor: forn, valor, vencimento: venc, mudou };
}

class ErroFretePagar extends Error {
	constructor(status, mensagem, erros = [], extra = {}) {
		super(mensagem);
		this.status = status;
		this.erros = erros;
		this.extra = extra;
	}
}

/**
 * Decide o título a gravar: { titulo, aviso, alterado } (titulo null = não gera). Lança ErroFretePagar 403 (mudou sem
 * a 1054.01) ou 422 (título inválido: nada é gravado).
 */
async function decidir(p, pedido, { podeAlterar, filial, req, transaction: t = null }) {
	if (!p) return { titulo: null, aviso: '', alterado: false };
	const alt = alteracoes(p, pedido);
	if (alt && alt.mudou && !podeAlterar) {
		const msg = 'Sem permissão para alterar a conta a pagar do frete no faturamento.';
		throw new ErroFretePagar(403, msg, [msg], { permissao: PERMISSAO_ALTERAR });
	}
	const final = alt && alt.mudou ? alt : { gerar: p.gerar, fornecedor: num(p.fornecedor && p.fornecedor.codigo), valor: p.valor, vencimento: p.vencimento };
	if (!final.gerar) {
		return { titulo: null, aviso: alt && alt.mudou ? 'Conta a pagar do frete não gerada nesta nota (escolhido no faturamento).' : p.motivo, alterado: !!(alt && alt.mudou) };
	}
	const erros = [];
	if (!final.fornecedor) erros.push('Informe o fornecedor.');
	if (!(final.valor > 0)) erros.push('Informe o valor (maior que zero).');
	if (!dataValida(final.vencimento)) erros.push('Informe o vencimento.');
	else if (vencimentos.erro(final.vencimento)) erros.push(vencimentos.erro(final.vencimento));
	const pl = await plano(p.plano.codigo, t);
	if (!pl) erros.push(`O plano financeiro ${p.plano.codigo} do parâmetro da empresa não existe.`);
	else if (!pl.ativo) erros.push(`O plano financeiro ${p.plano.codigo} do parâmetro da empresa está inativo.`);
	const titulo = {
		filial: num(filial), fornecedor: final.fornecedor, valor: final.valor, vencimento: final.vencimento,
		centro_custo: p.plano.codigo, depart: p.centro, parcela: 1, serie: 0, parcial: 'N', desconto: 0, juros: 0, valor_pago: 0,
	};
	if (!erros.length) {
		// Regras do Contas a pagar (empresa, fornecedor, centro de custo obrigatório...). O fornecedor trocado pelo usuário
		// passa também pelas restrições dele; o automático não depende de quem fatura (decisão 7)
		const cadastro = require('../../../controllers/financeiro/contas_pagar')._cadastro;
		erros.push(...await cadastro.validar(titulo, true, alt && alt.mudou ? req : null));
	}
	if (erros.length) {
		const lista = [...new Set(erros)].map((e) => `Conta a pagar do frete: ${e}`);
		throw new ErroFretePagar(422, lista.join(' '), lista);
	}
	return { titulo, aviso: '', alterado: !!(alt && alt.mudou) };
}

/** Grava o título em aberto ligado à nota (CHAVE_MVTO). Devolve o código do título. */
async function gravar(t, { titulo, proposta: p, nf, numero, serie, hoje }) {
	const hist = historico(p, numero);
	const competencia = `${hoje.data.slice(5, 7)}/${hoje.data.slice(0, 4)}`;
	const codigo = await b.inserir(`INSERT INTO ${b.FIN()}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, ID_PROJETO,
			PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO, COMPETENCIA, IMPRESSO,
			AGRUP_ORIGEM, AGRUP_DESTINO, PROVISAO)
		VALUES (:filial, :documento, :fornecedor, :valor, :vencimento, :historico, :plano, :serie, :centro, NULL, 'N', 0, 0, :hoje, 0, 0, :nf, 1, ' ',
			0, :competencia, 'N', 0, 0, 'N')`, {
		filial: titulo.filial, documento: String(numero).slice(0, 30), fornecedor: titulo.fornecedor, valor: titulo.valor, vencimento: titulo.vencimento,
		historico: Buffer.from(ascii(hist), 'latin1'), plano: titulo.centro_custo, serie: num(serie), centro: titulo.depart, hoje: hoje.data, nf: num(nf), competencia,
	}, t);
	return { codigo: num(codigo), historico: hist };
}

module.exports = { PERMISSAO_ALTERAR, DIAS_PADRAO, parametros, proposta, historico, alteracoes, decidir, gravar, somarDias, ErroFretePagar };
