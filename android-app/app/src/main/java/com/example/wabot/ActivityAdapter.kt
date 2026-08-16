package com.example.wabot

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import com.example.wabot.databinding.ItemActivityBinding

class ActivityAdapter(private val items: List<ActivityItem>) :
    RecyclerView.Adapter<ActivityAdapter.ViewHolder>() {

    inner class ViewHolder(val binding: ItemActivityBinding) : RecyclerView.ViewHolder(binding.root)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
        ViewHolder(ItemActivityBinding.inflate(LayoutInflater.from(parent.context), parent, false))

    override fun onBindViewHolder(holder: ViewHolder, position: Int) {
        val item = items[position]
        holder.binding.tvActivityTitle.text = item.title
        holder.binding.tvActivityDesc.text = item.description
    }

    override fun getItemCount() = items.size
}