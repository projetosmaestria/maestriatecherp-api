/*
 * SPED Fiscal: referências do bloco 0 (participantes, itens, unidades, naturezas da operação, informações complementares
 * e observações). O Guia só aceita no bloco 0 o que algum registro dos demais blocos cita (0150, 0190, 0200, 0400, 0450 e
 * 0460: "o valor informado deve existir em, pelo menos, um registro dos demais blocos").
 *
 * Interface para os blocos C e D (parte 2b) e H (2c): cada registro que cita um código chama o coletor
 *   ref.participante('C123', 'C100 nota 45')   COD_PART = C (cliente) ou F (fornecedor) + código do cadastro
 *   ref.item('P10', 'UN')                      COD_ITEM = P (produto) ou S (serviço) + código; unidade usada no documento
 *   ref.natureza(7)                            COD_NAT (transação da nota) do C170
 *   ref.informacaoComplementar('1', 'texto')   0450 (C110, D100...)
 *   ref.observacao('2', 'texto')               0460 (C195, D195...)
 *   ref.bem({ codigo: 'P10', ... })           0300, 0305 e 0600 (bem do CIAP citado no G125; etapa 4a)
 *   ref.conta(38)                              0500 (COD_CTA do H010: código reduzido do plano contábil; parte 2c)
 * e o bloco 0 é montado depois dos demais, só com o que foi citado.
 *
 * Desde a parte 2b os blocos C e D (blocoC.js, blocoD.js) chamam o coletor; a leitura direta do espelho da parte 2a
 * (coletarDoEspelho) saiu.
 */

class Referencias {
	constructor() {
		this.participantes = new Map(); // COD_PART -> [origens]
		this.itens = new Map(); // COD_ITEM -> Set(unidades usadas nos documentos)
		this.naturezas = new Set();
		this.infComplementares = new Map(); // COD_INF -> texto
		this.observacoes = new Map(); // COD_OBS -> texto
		this.contas = new Set(); // código reduzido do plano contábil (0500)
		this.bens = new Map(); // COD_IND_BEM -> bem do CIAP (0300, 0305 e 0600)
		this.avisos = [];
	}

	participante(codPart, origem) {
		const c = String(codPart || '').trim().toUpperCase();
		if (!/^[CF]\d+$/.test(c) || /^[CF]0+$/.test(c)) {
			this.avisos.push({ reg: '0150', chave: c || '(vazio)', mensagem: `participante inválido${origem ? ` em ${origem}` : ''}` });
			return null;
		}
		if (!this.participantes.has(c)) this.participantes.set(c, []);
		if (origem && this.participantes.get(c).length < 3) this.participantes.get(c).push(origem);
		return c;
	}

	item(codItem, unidade) {
		const c = String(codItem || '').trim().toUpperCase();
		if (!/^[PS]\d+$/.test(c)) {
			this.avisos.push({ reg: '0200', chave: c || '(vazio)', mensagem: 'item inválido' });
			return null;
		}
		if (!this.itens.has(c)) this.itens.set(c, new Set());
		const u = String(unidade || '').trim().toUpperCase();
		if (u) this.itens.get(c).add(u);
		return c;
	}

	natureza(codigo) {
		const n = Number(codigo);
		if (Number.isInteger(n) && n > 0) this.naturezas.add(n);
	}

	informacaoComplementar(codigo, texto) {
		if (codigo) this.infComplementares.set(String(codigo), texto);
	}

	observacao(codigo, texto) {
		if (codigo) this.observacoes.set(String(codigo), texto);
	}

	bem(b) {
		if (b && b.codigo && !this.bens.has(b.codigo)) this.bens.set(b.codigo, b);
	}

	conta(codigo) {
		const c = Number(codigo);
		if (Number.isInteger(c) && c > 0) this.contas.add(c);
		return Number.isInteger(c) && c > 0 ? c : null;
	}
}

// Modelos de cada registro de documento no escopo da etapa 2 (decisão 1)
const MODELOS_C100 = ['01', '1B', '04', '55', '65'];
const MODELOS_C500 = ['06', '28', '29', '66', '76'];
const MODELOS_D100 = ['07', '08', '8B', '09', '10', '11', '26', '27', '57', '63', '67'];
const MODELOS_D500 = ['21', '22'];
const MODELOS = new Set([...MODELOS_C100, ...MODELOS_C500, ...MODELOS_D100, ...MODELOS_D500]);
const SERIES_AVULSAS = /^89\d$/;
const cfops = (t) => String(t || '').split(/[^0-9.]+/).map((c) => c.replace(/\D/g, '')).filter(Boolean);

/**
 * A nota entra no arquivo? Regras do desktop (GerarArquivosNoBanco, l.5496–5700), sem a omissão silenciosa do modelo
 * 01: aqui ele sai só com a opção notasServico desligada e vira aviso (defeito 20 do levantamento).
 * nota = { MODELO, ORIGEM ('P' própria, 'T' terceiros), ENT_SAI, SITUACAO_NFE, CFOP, SERIE_FISCAL, CHAVE_NFE }
 */
function motivoExclusao(nota, opcoes = {}) {
	const modelo = String(nota.MODELO || '').trim().toUpperCase();
	const lista = cfops(nota.CFOP);
	if (!MODELOS.has(modelo)) return `modelo ${modelo || '(vazio)'} fora do SPED Fiscal`;
	if (modelo === '65' && nota.ENT_SAI === 'E') return 'NFC-e de entrada';
	if (nota.ENT_SAI === 'S' && ['06', '28', '29', '21', '22'].includes(modelo)) return `modelo ${modelo} de saída`;
	if (modelo === '01' && !opcoes.notasServico) return 'modelo 01 (nota de serviço) sem a opção de escriturar notas de serviço';
	// própria não transmitida (SITUACAO_NFE N): o desktop deixa de fora (GerarArquivosNoBanco, "não transmitida")
	const chave = String(nota.CHAVE_NFE || '').replace(/\D/g, '');
	if (nota.SITUACAO_NFE === 'N' && nota.ORIGEM !== 'T' && (['55', '57'].includes(modelo) || chave.length >= 25)) return 'nota própria não transmitida';
	if (!lista.length) return 'nota sem CFOP';
	if (lista.some((c) => c === '1405' || c === '2405')) return 'CFOP 1.405/2.405';
	if (modelo !== '55' && !opcoes.notasServico && lista.some((c) => c === '1933' || c === '2933')) return 'CFOP 1.933/2.933 fora do modelo 55 sem a opção de notas de serviço';
	if (modelo === '55' && lista.some((c) => c === '1353' || c === '2353')) return 'CFOP 1.353/2.353 no modelo 55';
	return null;
}

/** A nota tem C170 (itens)? Entradas (exceto importação própria e avulsas); nas saídas o C170 só sai com o C176. */
function temItens(nota) {
	const modelo = String(nota.MODELO || '').trim().toUpperCase();
	if (!['01', '1B', '04', '55'].includes(modelo)) return false;
	if (nota.ENT_SAI !== 'E') return false;
	if (SERIES_AVULSAS.test(String(nota.SERIE_FISCAL || '').trim())) return false;
	if (nota.ORIGEM === 'P' && cfops(nota.CFOP).some((c) => c.startsWith('3'))) return false;
	// entrada própria (nota emitida pela empresa) no modelo 55: o desktop só lança os itens com o participante do exterior
	if (nota.ORIGEM === 'P' && modelo === '55' && !nota.PARTICIPANTE_EX) return false;
	return true;
}

/**
 * Série do documento: nas entradas de terceiros dos modelos 55 e 57, a da chave de acesso (posições 23 a 25), como no
 * desktop (GerarArquivosNoBanco); senão a do cadastro da série. É ela que identifica a nota avulsa (séries 890 a 899).
 */
function serieFiscal(nota) {
	const chave = String(nota.CHAVE_NFE || '').replace(/\D/g, '');
	const modelo = String(nota.MODELO || '').trim();
	if (nota.ENT_SAI === 'E' && nota.ORIGEM === 'T' && ['55', '57'].includes(modelo) && chave.length === 44) return chave.slice(22, 25);
	return String(nota.SERIE_CADASTRO ?? nota.SERIE_FISCAL ?? '').trim();
}

module.exports = { Referencias, motivoExclusao, temItens, serieFiscal, MODELOS_C100, MODELOS_C500, MODELOS_D100, MODELOS_D500 };
