const CodRastreamento = require("../../models/vendas/codigo_rastreamento")
const Expedicao = require("../../models/vendas/expedicao")
const ExpedicaoFatur = require("../../models/vendas/expedicao_fatur")
const NotaFiscal = require("../../models/financeiro/faturamentos")
const Empresa = require('../../models/parametro/empresa')
const Transportadora = require('../../models/compra/fornecedor')
const Responsavel = require('../../models/vendas/colaborador')
const Veiculo = require('../../models/geral/veiculos')
const Cliente = require('../../models/geral/cliente')
const ProdNotas = require("../../models/vendas/prod_notas")
const ProdutosInfo = require("../../models/compra/produto")

module.exports.list = async params => {
    let expedicoes = await Expedicao.findAll({ where: { responsavel: params.userId }})
    
    for(let i = 0; i < expedicoes.length; i++){
        expedicoes[i] = expedicoes[i].dataValues
        
        // Buscar nome da transportadora
        if(expedicoes[i].transportadora) {
            let transportadoraInfo = await Transportadora.findOne({ 
                where: { codigo: expedicoes[i].transportadora } 
            })
            if(transportadoraInfo) {
                expedicoes[i].transportadora = transportadoraInfo.nome_fantasia
            }
        }

        if(expedicoes[i].responsavel) {
            let responsavelInfo = await Responsavel.findOne({
                where: { codigo: expedicoes[i].responsavel }
            })
            if(responsavelInfo) {
                expedicoes[i].responsavel = responsavelInfo.apelido
            }
        }

        if(expedicoes[i].veiculo){
            let veiculoInfo = await Veiculo.findOne({
                where: { codigo: expedicoes[i].veiculo }
            })
            if(veiculoInfo) {
                expedicoes[i].veiculo = veiculoInfo.placa
            }
        }
        
        let fatur = await ExpedicaoFatur.findAll({ 
            where: { expedicao: expedicoes[i].codigo }, 
            order: [['sequencia', 'asc']]
        })
        
        expedicoes[i].notas = []
        for(let x = 0; x < fatur.length; x++){
            fatur[x] = fatur[x].dataValues
            let nota = await NotaFiscal.findOne({ where: {codigo: fatur[x].faturamento}})
            if(nota != null){
                expedicoes[i].notas.push(nota)
            }
        }
    }

    return expedicoes
}

module.exports.details = async params => {
    let expedicao = await Expedicao.findOne({ where: { codigo: params.codigo, responsavel: params.userId }});
    expedicao = expedicao.dataValues;

    // Busca os dados da transportadora
    if (expedicao.transportadora) {
        let transportadora = await Transportadora.findOne({ where: { codigo: expedicao.transportadora } });
        expedicao.transportadora = transportadora ? transportadora.dataValues : null;
    }

    // Busca os dados do responsável
    if (expedicao.responsavel) {
        let responsavel = await Responsavel.findOne({ where: { codigo: expedicao.responsavel } });
        expedicao.responsavel = responsavel ? responsavel.dataValues : null;
    }

    let empresa = await Empresa.findAll();
    empresa = empresa[0].dataValues;
    expedicao.origem = [
        empresa.endereco,
        empresa.numero,
        empresa.complemento,
        empresa.bairro,
        empresa.cidade,
        empresa.estado,
        empresa.cep
    ].join(', ');

    let fatur = await ExpedicaoFatur.findAll({ where: { expedicao: expedicao.codigo }, order: [['sequencia', 'asc']]});

    expedicao.notas = [];
    for(let x = 0; x < fatur.length; x++) {
        fatur[x] = fatur[x].dataValues;
        let nota = await NotaFiscal.findOne({ where: { codigo: fatur[x].faturamento }});
        if(nota != null) {
            nota = nota.dataValues;

            // Busca os dados do cliente associado à nota
            if (nota.codigo_cli_for) {
                let cliente = await Cliente.findOne({ where: { codigo: nota.codigo_cli_for } });
                nota.cliente = cliente ? cliente.dataValues : null;
            }

            if (nota.codigo) {
                let produtosNotas = await ProdNotas.findOne({ where: { chave_mvto: nota.codigo } });
                nota.produtos = produtosNotas ? produtosNotas.dataValues : null;
            }

            expedicao.notas.push(nota);
        }
    }

    return expedicao;
};

module.exports.nf_entregue = async params => {
    let codRastreamento = await CodRastreamento.findOne({where: {cod_nf: params.cod_nf}})
    if(codRastreamento == null){

		//codRastreamento.data_cadastro = new Date().toISOString().split('T')[0]
        let codRastreamento = {
            codigo: null,
            cod_orcamento: 0,
            cod_nf: params.cod_nf,
            cod_rastreio: 0,
            data_coleta: new Date().toISOString().split('T')[0],
            data_previsao_entrega: new Date().toISOString().split('T')[0],
            data_entrega: new Date().toISOString().split('T')[0],
            data_cadastro: new Date().toISOString().split('T')[0],
            observacoes: '',
            valor_declarado: 0,
        }
        
        response = await CodRastreamento.create(codRastreamento)
    }else{
        codRastreamento.data_entrega = new Date().toISOString().split('T')[0]
        response = await CodRastreamento.update(codRastreamento)
    }
    
    return response
}